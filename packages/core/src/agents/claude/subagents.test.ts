import type { SDKMessage } from '@anthropic-ai/claude-agent-sdk';
import { describe, expect, it } from 'vitest';
import { SubagentTracker } from './subagents.js';

const sdk = (message: unknown) => message as SDKMessage;

const started = (taskId: string, extra: Record<string, unknown> = {}) =>
  sdk({
    type: 'system',
    subtype: 'task_started',
    task_id: taskId,
    tool_use_id: `tool-${taskId}`,
    description: `${taskId} task`,
    subagent_type: 'general-purpose',
    task_type: 'local_agent',
    ...extra,
  });

/** Response generated within a subagent */
const inside = (taskId: string, model: string, extra = {}) =>
  sdk({
    type: 'assistant',
    parent_tool_use_id: `tool-${taskId}`,
    agent_id: taskId,
    message: { model, content: [] },
    ...extra,
  });

const RUNNING = {
  parentId: null,
  kind: 'general-purpose',
  model: null,
  status: 'running',
  tokens: null,
  toolUses: null,
  durationMs: null,
};

describe('SubagentTracker', () => {
  it('notifies title and type when subagent starts', () => {
    const tracker = new SubagentTracker();

    expect(tracker.read(started('a-1'))).toEqual([
      { ...RUNNING, id: 'a-1', title: 'a-1 task' },
    ]);
  });

  it('reads actual model once from first subagent response', () => {
    const tracker = new SubagentTracker();
    tracker.read(started('a-1'));

    const first = tracker.read(inside('a-1', 'claude-sonnet-5-5'));
    const second = tracker.read(inside('a-1', 'claude-sonnet-5-5'));

    expect(first).toMatchObject([
      { id: 'a-1', model: 'claude-sonnet-5-5', status: 'running' },
    ]);
    expect(second).toEqual([]);
  });

  it('if subagent ID is missing from response, looks up the tool call', () => {
    const tracker = new SubagentTracker();
    tracker.read(started('a-1'));

    expect(
      tracker.read(inside('a-1', 'claude-haiku-5-5', { agent_id: undefined })),
    ).toMatchObject([{ id: 'a-1', model: 'claude-haiku-5-5' }]);
  });

  it('uses tool name at startup if provided, updates to actual model if received', () => {
    const tracker = new SubagentTracker();
    tracker.read(
      sdk({
        type: 'assistant',
        parent_tool_use_id: null,
        message: {
          model: 'claude-opus-5-5',
          content: [
            {
              type: 'tool_use',
              id: 'tool-a-1',
              name: 'Agent',
              input: { description: 'Implementation', model: 'sonnet' },
            },
          ],
        },
      }),
    );

    expect(tracker.read(started('a-1'))).toMatchObject([{ model: 'sonnet' }]);
    expect(tracker.read(inside('a-1', 'claude-sonnet-5-5'))).toMatchObject([
      { model: 'claude-sonnet-5-5' },
    ]);
  });

  it('if response precedes start event, remembers model and applies it', () => {
    const tracker = new SubagentTracker();

    expect(tracker.read(inside('a-1', 'claude-sonnet-5-5'))).toEqual([]);
    expect(tracker.read(started('a-1'))).toMatchObject([
      { id: 'a-1', model: 'claude-sonnet-5-5' },
    ]);
  });

  it('reports state, tokens, tool call count, and duration upon completion', () => {
    const tracker = new SubagentTracker();
    tracker.read(started('a-1'));

    const ended = tracker.read(
      sdk({
        type: 'system',
        subtype: 'task_notification',
        task_id: 'a-1',
        status: 'completed',
        usage: { total_tokens: 41_200, tool_uses: 17, duration_ms: 95_000 },
      }),
    );

    expect(ended).toMatchObject([
      {
        id: 'a-1',
        status: 'done',
        tokens: 41_200,
        toolUses: 17,
        durationMs: 95_000,
      },
    ]);
  });

  it('distinguishes between failure and interruption, reports once for same update', () => {
    const tracker = new SubagentTracker();
    tracker.read(started('a-1'));
    tracker.read(started('a-2'));
    const update = (taskId: string, status: string) =>
      sdk({
        type: 'system',
        subtype: 'task_updated',
        task_id: taskId,
        patch: { status },
      });
    const notice = (taskId: string, status: string) =>
      sdk({
        type: 'system',
        subtype: 'task_notification',
        task_id: taskId,
        status,
      });

    expect(tracker.read(update('a-1', 'failed'))).toMatchObject([
      { id: 'a-1', status: 'failed' },
    ]);
    expect(tracker.read(notice('a-1', 'failed'))).toEqual([]);
    expect(tracker.read(update('a-2', 'killed'))).toMatchObject([
      { id: 'a-2', status: 'stopped' },
    ]);
    expect(tracker.read(update('a-2', 'paused'))).toEqual([]);
  });

  it('notifies parent when subagent launches a subagent', () => {
    const tracker = new SubagentTracker();
    tracker.read(started('a-1'));

    expect(
      tracker.read(started('a-2', { parent_task_id: 'a-1', spawn_depth: 2 })),
    ).toMatchObject([{ id: 'a-2', parentId: 'a-1' }]);
  });

  it('resumes subagent with same id and keeps model unchanged', () => {
    const tracker = new SubagentTracker();
    tracker.read(started('a-1'));
    tracker.read(inside('a-1', 'claude-sonnet-5-5'));
    tracker.read(
      sdk({
        type: 'system',
        subtype: 'task_notification',
        task_id: 'a-1',
        status: 'completed',
        usage: { total_tokens: 100, tool_uses: 1, duration_ms: 10 },
      }),
    );

    expect(tracker.read(started('a-1', { description: '' }))).toEqual([
      {
        ...RUNNING,
        id: 'a-1',
        title: 'a-1 task',
        model: 'claude-sonnet-5-5',
      },
    ]);
  });

  it('shell command MCP task or hidden task is not a subagent', () => {
    const tracker = new SubagentTracker();

    expect(tracker.read(started('b-1', { task_type: 'local_bash' }))).toEqual(
      [],
    );
    expect(tracker.read(started('m-1', { task_type: 'mcp_task' }))).toEqual([]);
    expect(tracker.read(started('a-9', { ambient: true }))).toEqual([]);
    expect(
      tracker.read(
        sdk({
          type: 'system',
          subtype: 'task_notification',
          task_id: 'b-1',
          status: 'completed',
        }),
      ),
    ).toEqual([]);
  });

  it('workflow is shown as a single line', () => {
    const tracker = new SubagentTracker();

    expect(
      tracker.read(
        started('w-1', {
          task_type: 'local_workflow',
          subagent_type: undefined,
          description: 'Review workflow',
        }),
      ),
    ).toMatchObject([
      { id: 'w-1', title: 'Review workflow', kind: 'workflow' },
    ]);
  });
});
