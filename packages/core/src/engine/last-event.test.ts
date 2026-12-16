import { describe, expect, it } from 'vitest';
import type { SubagentSnapshot } from '../agents/adapter.js';
import type { TaskEventBody } from '../records.js';
import { LAST_TEXT_LIMIT, oneLine, summarizeEvent } from './last-event.js';

const AT = '2026-12-11T00:00:05.000Z';
const WORKSPACE = '/home/me/.yes-chef/workflows/w/tasks/task_1/workspace';

const summarize = (body: TaskEventBody) =>
  summarizeEvent(body, { at: AT, workspace: WORKSPACE });

const tool = (name: string, input: unknown): TaskEventBody => ({
  kind: 'tool',
  name,
  input,
  startsSubagent: false,
});

function subagent(patch: Partial<SubagentSnapshot> = {}): TaskEventBody {
  return {
    kind: 'subagent',
    agent: {
      id: 'a1',
      parentId: null,
      title: 'Inspect payment module',
      kind: 'general-purpose',
      model: null,
      status: 'running',
      tokens: null,
      toolUses: null,
      durationMs: null,
      ...patch,
    },
  };
}

describe('summarizeEvent', () => {
  it('agent text concatenates text fragments', () => {
    expect(
      summarize({
        kind: 'text',
        parts: [
          { type: 'text', text: 'There are two options.' },
          { type: 'a2ui', surfaceId: 's1', messages: [], hasAction: true },
          { type: 'text', text: 'Which one?' },
        ],
      }),
    ).toEqual({
      kind: 'text',
      text: 'There are two options. Which one?',
      at: AT,
    });
  });

  it('text without fragments in A2UI screen is empty string', () => {
    expect(
      summarize({
        kind: 'text',
        parts: [
          { type: 'a2ui', surfaceId: 's1', messages: [], hasAction: false },
          { type: 'a2ui-error', raw: '{', error: 'Missing closing bracket' },
        ],
      }),
    ).toEqual({ kind: 'text', text: '', at: AT });
  });

  it('tool call has tool name and one core argument, workspace path is omitted', () => {
    expect(
      summarize(
        tool('Edit', { file_path: `${WORKSPACE}/src/payment/retry.ts` }),
      ),
    ).toMatchObject({ kind: 'tool', text: 'Edit src/payment/retry.ts' });
    expect(summarize(tool('Bash', { command: 'pnpm test' }))).toMatchObject({
      kind: 'tool',
      text: 'Bash pnpm test',
    });
    expect(summarize(tool('Glob', { path: WORKSPACE }))).toMatchObject({
      text: 'Glob .',
    });
    expect(summarize(tool('Read', { file_path: '/etc/hosts' }))).toMatchObject({
      text: 'Read /etc/hosts',
    });
    // Leaves other folders that only share the workspace and name unchanged.
    expect(
      summarize(tool('Read', { file_path: `${WORKSPACE}0/a.ts` })),
    ).toMatchObject({ text: `Read ${WORKSPACE}0/a.ts` });
  });

  it('workspace prefix in window path is omitted', () => {
    expect(
      summarizeEvent(tool('Edit', { file_path: 'C:\\ws\\task_1\\src\\a.ts' }), {
        at: AT,
        workspace: 'C:\\ws\\task_1',
      }),
    ).toMatchObject({ text: 'Edit src\\a.ts' });
  });

  it('core argument is the text value that appears first in defined order', () => {
    expect(
      summarize(
        tool('Grep', {
          pattern: 'retry',
          path: `${WORKSPACE}/src`,
          glob: '*.ts',
        }),
      ),
    ).toMatchObject({ text: 'Grep src' });
    expect(
      summarize(tool('WebFetch', { prompt: 'Summary', url: 'https://a.dev' })),
    ).toMatchObject({ text: 'WebFetch https://a.dev' });
    expect(
      summarize(tool('Custom', { file_path: 3, path: ' ', query: 'Payment' })),
    ).toMatchObject({ text: 'Custom Payment' });
  });

  it('without core argument tool call uses only tool name', () => {
    expect(summarize(tool('TodoWrite', { todos: [] }))).toMatchObject({
      text: 'TodoWrite',
    });
    expect(summarize(tool('Mystery', null))).toMatchObject({ text: 'Mystery' });
  });

  it('subagent launching tool call follows the same pattern', () => {
    expect(
      summarize({
        kind: 'tool',
        name: 'Agent',
        input: {
          description: 'Inspect payment module',
          prompt: 'Long instruction',
        },
        startsSubagent: true,
      }),
    ).toMatchObject({ kind: 'tool', text: 'Agent Inspect payment module' });
  });

  it('tool call for declaring command does not summarize', () => {
    expect(summarize(tool('Bash', { command: 'yes-chef ask' }))).toBeNull();
    expect(
      summarize(
        tool('Bash', { command: "yes-chef done <<'EOF'\nResult\nEOF" }),
      ),
    ).toBeNull();
    expect(summarize(tool('Bash', { command: 'yes-chef task' }))).toMatchObject(
      { text: 'Bash yes-chef task' },
    );
  });

  it('subagent summarizes only when running', () => {
    expect(summarize(subagent())).toEqual({
      kind: 'subagent',
      text: 'Inspect payment module',
      at: AT,
    });
    expect(summarize(subagent({ status: 'done' }))).toBeNull();
    expect(summarize(subagent({ status: 'failed' }))).toBeNull();
  });

  it('approval request summarizes like tool call', () => {
    expect(
      summarize({
        kind: 'approval-request',
        id: 'a1',
        tool: 'Bash',
        input: { command: 'rm -rf build' },
      }),
    ).toEqual({ kind: 'approval', text: 'Bash rm -rf build', at: AT });
  });

  it('returns plugin node summary', () => {
    expect(
      summarize({
        kind: 'plugin-start',
        use: 'telegram/send-message',
        input: { text: 'Hello' },
      }),
    ).toEqual({ kind: 'plugin', text: 'telegram/send-message', at: AT });
  });

  it('returns screen text if user message has screen text', () => {
    expect(
      summarize({ kind: 'user', text: '{"pick":"a"}', display: 'Option A' }),
    ).toEqual({ kind: 'user', text: 'Option A', at: AT });
    expect(summarize({ kind: 'user', text: 'Proceed' })).toMatchObject({
      text: 'Proceed',
    });
  });

  it('skips events that do not describe the current action', () => {
    const others: TaskEventBody[] = [
      { kind: 'prompt', text: 'Initial message' },
      { kind: 'declared', state: 'ask' },
      { kind: 'turn-end', ok: true },
      { kind: 'node-start', type: 'agent', name: 'Review' },
      { kind: 'node-end', status: 'done' },
      { kind: 'status', status: 'action-required', reason: 'question' },
      { kind: 'condition', left: 1, op: 'eq', right: 1, result: true },
      { kind: 'notify', title: 'Notify', body: 'Body' },
      { kind: 'title', title: 'New title', previous: 'Old title' },
      { kind: 'compact', preTokens: 100, postTokens: 10 },
      { kind: 'approval-answer', id: 'a1', allow: true },
      { kind: 'plugin-end', ok: true },
      { kind: 'stop-blocked', count: 1 },
      {
        kind: 'declare-rejected',
        error: { code: 'OUTPUT_SCHEMA', message: 'Invalid output' },
      },
      { kind: 'human', action: 'proceed' },
      { kind: 'task-created', trigger: { id: 'manual', on: 'manual' } },
    ];

    for (const body of others) expect(summarize(body)).toBeNull();
  });
});

describe('oneLine', () => {
  it('reduces newlines and consecutive spaces to a single space', () => {
    expect(oneLine('  First line\n\nSecond   line\tDone  ')).toBe(
      'First line Second line Done',
    );
  });

  it('truncates at maximum character count without splitting emojis', () => {
    expect(oneLine('가'.repeat(LAST_TEXT_LIMIT))).toBe(
      '가'.repeat(LAST_TEXT_LIMIT),
    );
    expect(oneLine('가'.repeat(LAST_TEXT_LIMIT + 40))).toBe(
      '가'.repeat(LAST_TEXT_LIMIT),
    );
    expect(oneLine('😀'.repeat(LAST_TEXT_LIMIT + 1))).toBe(
      '😀'.repeat(LAST_TEXT_LIMIT),
    );
  });
});
