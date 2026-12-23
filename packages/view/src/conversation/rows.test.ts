import type {
  ChatEvent,
  SubagentSnapshot,
  TaskEvent,
} from '@yes-chef/core/api';
import { describe, expect, it } from 'vitest';
import { chatEvent, taskEvent } from '../test/records';
import {
  foldTools,
  buildChatTimeline,
  chatReply,
  buildTimeline,
  sameRow,
  type Row,
  type TimelineContext,
  type TimelineEvent,
} from './rows';

const CONTEXT: TimelineContext = {
  run: 'r1',
  approval: null,
  awaitingChoice: true,
};

const r1 = { run: 'r1', node: 'n1' };
const r2 = { run: 'r2', node: 'n2' };

function nodeStart(seq: number, envelope = r1, name = 'Review'): TaskEvent {
  return taskEvent(seq, { kind: 'node-start', type: 'agent', name }, envelope);
}

function text(seq: number, envelope: object = r1): TaskEvent {
  return taskEvent(seq, { kind: 'text', text: `${seq}` }, envelope);
}

function tool(seq: number): TaskEvent {
  return taskEvent(
    seq,
    { kind: 'tool', name: 'Read', input: { seq }, startsSubagent: false },
    r1,
  );
}

function subagent(seq: number, patch: Partial<SubagentSnapshot>): TaskEvent {
  return taskEvent(
    seq,
    {
      kind: 'subagent',
      agent: {
        id: 'a1',
        parentId: null,
        title: 'Code review',
        kind: 'general-purpose',
        model: null,
        status: 'running',
        tokens: null,
        toolUses: null,
        durationMs: null,
        ...patch,
      },
    },
    r1,
  );
}

/** Each line includes its type and first sequence number. */
const shape = <E extends TimelineEvent>(rows: Row<E>[]) =>
  rows.map((row) =>
    row.type === 'event'
      ? `${row.event.kind}:${row.key}`
      : `${row.type}:${row.key}`,
  );

describe('buildTimeline: groups by node execution', () => {
  it('events arriving after next execution are attached to original execution', () => {
    const { groups } = buildTimeline(
      [nodeStart(1), nodeStart(2, r2), text(3, r1), text(4, r2)],
      CONTEXT,
    );
    expect(groups.map((group) => shape(group.rows))).toEqual([
      ['text:3'],
      ['text:4'],
    ]);
  });
  it('groups by node execution, and records before first node are placed in task batch', () => {
    const { groups } = buildTimeline(
      [
        taskEvent(1, {
          kind: 'task-created',
          trigger: { id: 'manual', on: 'manual' },
        }),
        nodeStart(2),
        taskEvent(3, { kind: 'prompt', text: '시작' }, r1),
        text(4),
        taskEvent(
          5,
          { kind: 'node-start', type: 'plugin', name: 'Report' },
          r2,
        ),
        taskEvent(
          6,
          { kind: 'plugin-start', use: 'telegram/send-message', input: {} },
          r2,
        ),
        taskEvent(7, { kind: 'plugin-end', ok: true }, r2),
      ],
      CONTEXT,
    );

    expect(
      groups.map((group) => [group.key, group.start?.name ?? null]),
    ).toEqual([
      ['task', null],
      ['r1', 'Review'],
      ['r2', 'Report'],
    ]);
    expect(shape(groups[0]!.rows)).toEqual(['task-created:1']);
    expect(shape(groups[1]!.rows)).toEqual(['prompt:3', 'text:4']);
    expect(shape(groups[2]!.rows)).toEqual(['plugin-start:6', 'plugin-end:7']);
  });

  it('returns plugin node task title change as a single line entry', () => {
    const { groups } = buildTimeline(
      [
        taskEvent(1, { kind: 'node-start', type: 'plugin', name: '제목' }, r2),
        taskEvent(
          2,
          {
            kind: 'plugin-start',
            use: 'chef-core/set-title',
            input: { title: 'PR 1 task' },
          },
          r2,
        ),
        taskEvent(
          3,
          {
            kind: 'title',
            title: 'PR 1 task',
            previous: 'Development 2026-12-13 15:52',
          },
          r2,
        ),
        taskEvent(4, { kind: 'plugin-end', ok: true }, r2),
      ],
      CONTEXT,
    );

    expect(shape(groups[0]!.rows)).toEqual([
      'plugin-start:2',
      'title:3',
      'plugin-end:4',
    ]);
  });

  it('reads session written by the execution from the first encountered record', () => {
    const { groups } = buildTimeline(
      [
        nodeStart(1),
        taskEvent(2, { kind: 'prompt', text: '시작' }, r1),
        text(3, { ...r1, session: 'S1' }),
      ],
      CONTEXT,
    );

    expect(groups[0]!.session).toBe('S1');
  });
});

describe('buildTimeline: line', () => {
  it('normal turn and approval responses are not split into two lines, only failed turns remain', () => {
    const { groups } = buildTimeline(
      [
        nodeStart(1),
        taskEvent(2, { kind: 'turn-end', ok: true }, r1),
        taskEvent(3, { kind: 'approval-answer', id: 'p1', allow: true }, r1),
        taskEvent(
          4,
          {
            kind: 'turn-end',
            ok: false,
            error: { code: 'EXTERNAL', message: 'Usage limit' },
          },
          r1,
        ),
      ],
      CONTEXT,
    );

    expect(shape(groups[0]!.rows)).toEqual(['turn-end:4']);
  });

  it('each subagent appears once at its first occurrence and shows its final state', () => {
    const last = subagent(5, { status: 'done', toolUses: 4 });
    const { groups } = buildTimeline(
      [
        nodeStart(1),
        subagent(2, {}),
        text(3),
        subagent(4, { model: 'haiku' }),
        last,
        subagent(6, { id: 'a2', title: '테스트' }),
      ],
      CONTEXT,
    );

    const rows = groups[0]!.rows;
    expect(shape(rows)).toEqual(['subagent:2', 'text:3', 'subagent:6']);
    expect(rows[0]).toMatchObject({ type: 'subagent', event: last });
  });

  it('attaches response to approval request', () => {
    const request = (seq: number, id: string) =>
      taskEvent(
        seq,
        { kind: 'approval-request', id, tool: 'Bash', input: {} },
        r1,
      );
    const { groups } = buildTimeline(
      [
        nodeStart(1),
        request(2, 'yes'),
        taskEvent(3, { kind: 'approval-answer', id: 'yes', allow: true }, r1),
        request(4, 'no'),
        taskEvent(5, { kind: 'approval-answer', id: 'no', allow: false }, r1),
        request(6, 'gone'),
        request(7, 'now'),
      ],
      { ...CONTEXT, approval: 'now' },
    );

    expect(
      groups[0]!.rows.map((row) =>
        row.type === 'approval' ? row.state : null,
      ),
    ).toEqual(['allowed', 'denied', 'closed', 'pending']);
  });

  it('groups tool calls with short progress but keeps the final reply visible', () => {
    const many = [tool(2), tool(3), text(4), tool(5), tool(6)];
    const { groups } = buildTimeline(
      [nodeStart(1), ...many, text(10)],
      CONTEXT,
    );

    const rows = foldTools(groups[0]!.rows);
    expect(shape(rows)).toEqual(['tools:2', 'text:10']);
    expect(rows[0]).toMatchObject({ type: 'tools', events: many });
  });
});

describe('buildTimeline: active question', () => {
  const events = [
    nodeStart(1),
    taskEvent(2, { kind: 'prompt', text: '시작' }, r1),
    text(3),
    taskEvent(4, { kind: 'user', text: 'Please fix it' }, r1),
    text(5),
    text(6),
  ];
  const live = (rows: Row[]) =>
    rows.flatMap((row) => (row.type === 'text' ? [row.question] : []));

  it('allows a reply only to the latest message in the current turn', () => {
    const timeline = buildTimeline(events, CONTEXT);

    expect(live(timeline.groups[0]!.rows)).toEqual([false, false, true]);
    expect(timeline.question).toBe(6);
  });

  it('cannot trigger any action when unable to send messages', () => {
    const timeline = buildTimeline(events, {
      ...CONTEXT,
      awaitingChoice: false,
    });

    expect(live(timeline.groups[0]!.rows)).toEqual([false, false, false]);
    expect(timeline.question).toBeUndefined();
  });

  it('returns the answer for the previous node execution as undefined', () => {
    const timeline = buildTimeline(events, { ...CONTEXT, run: 'r2' });

    expect(live(timeline.groups[0]!.rows)).toEqual([false, false, false]);
  });
});

describe('sameRow', () => {
  it("treats a record as unchanged if it's attached and unchanged, otherwise treats it as different", () => {
    const before = [nodeStart(1), subagent(2, {}), text(3), tool(4)];
    const after = [...before, subagent(5, { status: 'done' })];

    const old = buildTimeline(before, CONTEXT).groups[0]!.rows;
    const next = buildTimeline(after, CONTEXT).groups[0]!.rows;

    expect(old.map((row, index) => sameRow(row, next[index]!))).toEqual([
      false,
      true,
      true,
    ]);
  });

  it('keeps records grouped as equal only if all contained records are identical', () => {
    const many = [tool(2), tool(3)];
    const first = (events: TaskEvent[]) =>
      foldTools(
        buildTimeline([nodeStart(1), ...events], CONTEXT).groups[0]!.rows,
      )[0]!;
    const one = first(many);
    const same = first(many);
    const more = first([...many, tool(20)]);

    expect(sameRow(one, same)).toBe(true);
    expect(sameRow(one, more)).toBe(false);
  });
});

describe('buildChatTimeline: assistant conversation', () => {
  const agent = (seq: number, status: SubagentSnapshot['status']): ChatEvent =>
    chatEvent(seq, {
      kind: 'subagent',
      agent: {
        id: 'a1',
        parentId: null,
        title: 'Check definition',
        kind: 'general-purpose',
        model: null,
        status,
        tokens: null,
        toolUses: null,
        durationMs: null,
      },
    });
  const said = (seq: number): ChatEvent =>
    chatEvent(seq, { kind: 'text', text: `${seq}` });
  const used = (seq: number): ChatEvent =>
    chatEvent(seq, {
      kind: 'tool',
      name: 'Read',
      input: { seq },
      startsSubagent: false,
    });

  it('creates a line with the same rules as a task without grouping, keeps assistant conversation records unchanged', () => {
    const rows = buildChatTimeline(
      [
        chatEvent(1, {
          kind: 'user',
          text: 'Create it',
          workflows: [{ id: 'dev', name: 'Development' }],
        }),
        said(2),
        agent(3, 'running'),
        chatEvent(4, {
          kind: 'workflow-saved',
          workflow: 'dev',
          name: 'Development',
          created: false,
        }),
        chatEvent(5, {
          kind: 'profile-saved',
          profile: 'p-1',
          plugin: 'telegram',
          type: 'bot',
          name: 'Notification bot',
          created: true,
        }),
        agent(6, 'done'),
        chatEvent(7, { kind: 'turn-end', ok: true }),
        chatEvent(8, {
          kind: 'error',
          error: { code: 'EXTERNAL', message: 'Could not start' },
        }),
        chatEvent(9, { kind: 'human', action: 'interrupt' }),
        chatEvent(10, {
          kind: 'turn-end',
          ok: false,
          error: { code: 'EXTERNAL', message: 'Failure' },
        }),
      ],
      { approval: null },
    );

    expect(shape(rows)).toEqual([
      'user:1',
      'text:2',
      'subagent:3',
      'workflow-saved:4',
      'profile-saved:5',
      'error:8',
      'human:9',
      'turn-end:10',
    ]);
    const sub = rows[2]!;
    expect(sub.type === 'subagent' && sub.event.agent.status).toBe('done');
    // Older replies stay read-only.
    expect(rows[1]).toMatchObject({ type: 'text', question: false });
  });

  it('appends the response and current pending request to the approval request', () => {
    const ask = (seq: number, id: string): ChatEvent =>
      chatEvent(seq, {
        kind: 'approval-request',
        id,
        tool: 'Bash',
        input: {},
      });
    const rows = buildChatTimeline(
      [
        ask(1, 'a1'),
        chatEvent(2, { kind: 'approval-answer', id: 'a1', allow: false }),
        ask(3, 'a2'),
        ask(4, 'a3'),
      ],
      { approval: 'a3' },
    );

    expect(
      rows.map((row) => (row.type === 'approval' ? row.state : row.type)),
    ).toEqual(['denied', 'closed', 'pending']);
  });

  it('groups even two calls and does not collapse questions, diagrams or user input', () => {
    const ask = chatEvent(3, {
      kind: 'text',
      text: 'Continue?',
    });
    const diagram = chatEvent(5, {
      kind: 'text',
      text: '```mermaid\nflowchart LR\n A --> B\n```',
    });
    const user = chatEvent(7, { kind: 'user', text: 'Yes' });
    expect(
      shape(
        buildChatTimeline(
          [
            used(1),
            used(2),
            ask,
            used(4),
            diagram,
            used(6),
            user,
            used(8),
            used(9),
          ],
          { approval: null },
        ),
      ),
    ).toEqual([
      'tools:1',
      'text:3',
      'tool:4',
      'text:5',
      'tool:6',
      'user:7',
      'tools:8',
    ]);
  });

  it('only enables the requested answer outside a pending approval', () => {
    const input = [said(1), said(2)];
    expect(
      buildChatTimeline(input, { approval: null, question: 2 }),
    ).toMatchObject([{ question: false }, { question: true }]);
    expect(
      buildChatTimeline(input, { approval: 'x', question: 2 }),
    ).toMatchObject([{ question: false }, { question: false }]);
  });

  it('preserves the active question during progress but never revives one from a different turn', () => {
    const prompt = chatEvent(1, {
      kind: 'text',
      text: 'Which scope?\n- All\n- Mine',
    });
    const update = chatEvent(3, {
      kind: 'text',
      text: 'Checking the current settings.',
    });
    const end = chatEvent(4, { kind: 'turn-end', ok: true });
    expect(chatReply([prompt, used(2), update, used(4)], true)).toEqual({
      question: 1,
      replyTo: 3,
    });
    expect(chatReply([prompt, used(2), update, end], false)).toEqual({
      question: 3,
      replyTo: 3,
    });
    expect(
      chatReply(
        [prompt, end, chatEvent(5, { kind: 'user', text: 'All' }), said(6)],
        true,
      ),
    ).toBeUndefined();
    expect(
      chatReply([prompt, chatEvent(2, { kind: 'turn-end', ok: false })], false),
    ).toBeUndefined();
  });
});
