import type { SDKMessage } from '@anthropic-ai/claude-agent-sdk';
import { describe, expect, it } from 'vitest';
import { ContextMeter, contextWindowOf, toAgentEvents } from './events.js';

const sdk = (message: unknown) => message as SDKMessage;

const REPORT = {
  totalTokens: 84_000,
  maxTokens: 1_000_000,
  rawMaxTokens: 200_000,
  percentage: 42,
  model: 'claude-opus-5-5',
};

describe('toAgentEvents', () => {
  it("rearranges main agent's text and tool calls in sequence", () => {
    const events = toAgentEvents(
      sdk({
        type: 'assistant',
        parent_tool_use_id: null,
        message: {
          content: [
            { type: 'text', text: 'I will check.' },
            { type: 'tool_use', name: 'AskUserQuestion', input: {} },
            { type: 'tool_use', name: 'Bash', input: { command: 'ls' } },
            {
              type: 'tool_use',
              name: 'Agent',
              input: { description: 'Implementation' },
            },
          ],
        },
      }),
    );

    expect(events).toEqual([
      { type: 'text', text: 'I will check.' },
      {
        type: 'tool',
        name: 'Bash',
        input: { command: 'ls' },
        startsSubagent: false,
      },
      {
        type: 'tool',
        name: 'Agent',
        input: { description: 'Implementation' },
        startsSubagent: true,
      },
    ]);
  });

  it('does not pass text and tool calls inside subagent', () => {
    const events = toAgentEvents(
      sdk({
        type: 'assistant',
        parent_tool_use_id: 'tool-1',
        message: {
          content: [
            { type: 'text', text: 'Subagent text' },
            { type: 'tool_use', name: 'AskUserQuestion', input: {} },
            { type: 'tool_use', name: 'Bash', input: { command: 'ls' } },
          ],
        },
      }),
    );

    expect(events).toEqual([]);
  });

  it('reads prefix and suffix token counts at compact boundary', () => {
    expect(
      toAgentEvents(
        sdk({
          type: 'system',
          subtype: 'compact_boundary',
          compact_metadata: {
            trigger: 'manual',
            pre_tokens: 60946,
            post_tokens: 9788,
          },
        }),
      ),
    ).toEqual([{ type: 'compact', preTokens: 60946, postTokens: 9788 }]);
  });

  it('emits turn-end for each turn result and includes the failure reason on error', () => {
    expect(
      toAgentEvents(
        sdk({ type: 'result', subtype: 'success', is_error: false }),
      ),
    ).toEqual([{ type: 'turn-end', ok: true }]);
    expect(
      toAgentEvents(
        sdk({
          type: 'result',
          subtype: 'success',
          is_error: true,
          result: 'API Error: 529 overloaded',
        }),
      ),
    ).toEqual([
      { type: 'turn-end', ok: false, message: 'API Error: 529 overloaded' },
    ]);
    expect(
      toAgentEvents(
        sdk({
          type: 'result',
          subtype: 'error_during_execution',
          is_error: true,
          errors: ['boom'],
        }),
      ),
    ).toEqual([{ type: 'turn-end', ok: false, message: 'boom' }]);
  });

  it('carries over session accumulated cost from turn result', () => {
    expect(
      toAgentEvents(
        sdk({
          type: 'result',
          subtype: 'success',
          is_error: false,
          total_cost_usd: 0.4213,
        }),
      ),
    ).toStrictEqual([{ type: 'turn-end', ok: true, sessionCostUsd: 0.4213 }]);
    expect(
      toAgentEvents(
        sdk({
          type: 'result',
          subtype: 'error_during_execution',
          is_error: true,
          errors: ['boom'],
          total_cost_usd: 0,
        }),
      ),
    ).toStrictEqual([
      { type: 'turn-end', ok: false, message: 'boom', sessionCostUsd: 0 },
    ]);
  });

  it('does not assign cost to turn result without cost', () => {
    expect(
      toAgentEvents(
        sdk({ type: 'result', subtype: 'success', is_error: false }),
      ),
    ).toStrictEqual([{ type: 'turn-end', ok: true }]);
  });
});

describe('ContextMeter', () => {
  it('adds usage from response and only alerts if nearly equal', () => {
    const meter = new ContextMeter();
    const response = (usage: Record<string, number>) => ({
      model: 'claude-opus-5-5',
      usage,
    });

    expect(
      meter.fromResponse(
        response({
          input_tokens: 1_000,
          cache_creation_input_tokens: 2_000,
          cache_read_input_tokens: 30_000,
          output_tokens: 500,
        }),
      ),
    ).toEqual({
      type: 'context',
      usedTokens: 33_500,
      windowTokens: null,
      model: 'claude-opus-5-5',
    });
    expect(
      meter.fromResponse(
        response({ input_tokens: 33_900, output_tokens: 100 }),
      ),
    ).toBeNull();
  });

  it('does not count usage from Claude Code-generated messages', () => {
    expect(
      new ContextMeter().fromResponse({
        model: '<synthetic>',
        usage: { input_tokens: 9_000, output_tokens: 10 },
      }),
    ).toBeNull();
  });

  it('once sets window size, appends it to subsequent response usage', () => {
    const meter = new ContextMeter();
    meter.fromReport(REPORT);

    expect(
      meter.fromResponse({
        model: 'claude-opus-5-5',
        usage: { input_tokens: 90_000, output_tokens: 0 },
      }),
    ).toEqual({
      type: 'context',
      usedTokens: 90_000,
      windowTokens: 200_000,
      model: 'claude-opus-5-5',
    });
  });
});

describe('contextWindowOf', () => {
  it('selects window size matching report percentage and size, uses compact window if both match', () => {
    expect(contextWindowOf(REPORT)).toBe(200_000);
    expect(contextWindowOf({ ...REPORT, percentage: 8 })).toBe(1_000_000);
    expect(
      contextWindowOf({ ...REPORT, totalTokens: 100, percentage: 0 }),
    ).toBe(200_000);
    expect(contextWindowOf({ ...REPORT, rawMaxTokens: 0 })).toBe(1_000_000);
    expect(
      contextWindowOf({ ...REPORT, rawMaxTokens: 0, maxTokens: 0 }),
    ).toBeNull();
  });
});
