import { describe, expect, it } from 'vitest';
import { chat, chatEvent, task, userEvent } from '../test/records';
import {
  byRecentChat,
  hasGap,
  matchesFilter,
  mergeEvents,
  newerRecords,
  updateLast,
  upsertTask,
  withLast,
  upsertChat,
  withoutChat,
  withoutWorkflow,
} from './cache';

describe('mergeEvents', () => {
  it('inserts new record in seq order and discards existing ones', () => {
    const merged = mergeEvents(
      [userEvent(1), userEvent(3)],
      [userEvent(3), userEvent(2), userEvent(4)],
    );

    expect(merged.map((event) => event.seq)).toEqual([1, 2, 3, 4]);
  });

  it('consolidates all incoming events based on duplicate count in response', () => {
    const fetched = [userEvent(2), userEvent(1), userEvent(2)];
    const merged = mergeEvents(fetched, [userEvent(3)]);
    expect(merged.map((event) => event.seq)).toEqual([1, 2, 3]);
    expect(fetched.map((event) => event.seq)).toEqual([2, 1, 2]);
  });

  it('sorts reversed input when first or identical event is present', () => {
    const fetched = [userEvent(3), userEvent(2)];
    expect(mergeEvents(fetched)).toEqual([userEvent(2), userEvent(3)]);
    expect(mergeEvents(fetched, [userEvent(3)])).toEqual([
      userEvent(2),
      userEvent(3),
    ]);
  });

  it('returns the same array when no additions are needed', () => {
    const base = [userEvent(1), userEvent(2)];

    expect(mergeEvents(base, [userEvent(2)])).toBe(base);
  });
});

describe('hasGap', () => {
  it('returns false if seq continues, true if skipped', () => {
    expect(hasGap([userEvent(4), userEvent(5), userEvent(6)])).toBe(false);
    expect(hasGap([userEvent(1), userEvent(3)])).toBe(true);
    expect(hasGap([])).toBe(false);
  });
});

describe('matchesFilter', () => {
  it('checks only defined conditions', () => {
    const asking = task({
      workflow: 'a',
      status: 'action-required',
      reason: 'question',
    });

    expect(matchesFilter(asking, {})).toBe(true);
    expect(matchesFilter(asking, { workflow: 'a' })).toBe(true);
    expect(matchesFilter(asking, { workflow: 'b' })).toBe(false);
    expect(
      matchesFilter(asking, { workflow: 'a', status: 'action-required' }),
    ).toBe(true);
    expect(matchesFilter(asking, { status: 'running' })).toBe(false);
  });
});

describe('upsertTask', () => {
  it('modifies tasks in place within the list', () => {
    const list = [task({ id: 'a' }), task({ id: 'b' }), task({ id: 'c' })];

    const next = upsertTask(
      list,
      task({ id: 'b', status: 'action-required', reason: 'question' }),
      {},
    );

    expect(next.map((item) => [item.id, item.status])).toEqual([
      ['a', 'running'],
      ['b', 'action-required'],
      ['c', 'running'],
    ]);
  });

  it('appends new task to the end', () => {
    const next = upsertTask([task({ id: 'a' })], task({ id: 'b' }), {});

    expect(next.map((item) => item.id)).toEqual(['a', 'b']);
  });

  it('removes tasks that no longer meet conditions', () => {
    const list = [
      task({ id: 'a', status: 'action-required', reason: 'question' }),
    ];

    const next = upsertTask(list, task({ id: 'a', status: 'running' }), {
      status: 'action-required',
    });

    expect(next).toEqual([]);
  });

  it("rejects new tasks that don't meet criteria and returns same array", () => {
    const list = [task({ id: 'a', workflow: 'w1' })];

    expect(
      upsertTask(list, task({ id: 'b', workflow: 'w2' }), { workflow: 'w1' }),
    ).toBe(list);
  });

  it('ignores older tasks than those in the list', () => {
    const list = [
      task({
        id: 'a',
        status: 'finished',
        reason: 'done',
        updatedAt: '2026-12-11T00:00:02.000Z',
      }),
    ];

    const next = upsertTask(
      list,
      task({
        id: 'a',
        status: 'running',
        updatedAt: '2026-12-11T00:00:01.000Z',
      }),
      {},
    );

    expect(next).toBe(list);
  });
});

describe('newerRecords', () => {
  it('caches only tasks that are newer than in the cache', () => {
    // Stream-received states during retrieval might be newer than the retrieved results
    const fetched = [
      task({
        id: 'a',
        status: 'running',
        updatedAt: '2026-12-11T00:00:01.000Z',
      }),
      task({
        id: 'b',
        status: 'running',
        updatedAt: '2026-12-11T00:00:05.000Z',
      }),
    ];
    const cached = [
      task({
        id: 'a',
        status: 'action-required',
        reason: 'question',
        updatedAt: '2026-12-11T00:00:02.000Z',
      }),
      task({
        id: 'b',
        status: 'queued',
        updatedAt: '2026-12-11T00:00:00.000Z',
      }),
      task({
        id: 'c',
        status: 'finished',
        reason: 'done',
        updatedAt: '2026-12-11T00:00:09.000Z',
      }),
    ];

    const next = newerRecords(fetched, cached);

    expect(next.map((item) => [item.id, item.status])).toEqual([
      ['a', 'action-required'],
      ['b', 'running'],
    ]);
  });

  it('returns the list unchanged if no cache exists', () => {
    const fetched = [task()];

    expect(newerRecords(fetched, undefined)).toBe(fetched);
  });
});

describe('withLast', () => {
  const last = (text: string, at = '2026-12-11T00:00:05.000Z') =>
    ({ kind: 'tool', text, at }) as const;

  it('updates only the last event summary while keeping updatedAt unchanged', () => {
    const before = task({ status: 'running' });

    expect(withLast(before, last('Bash pnpm test'))).toEqual({
      ...before,
      last: last('Bash pnpm test'),
    });
  });

  it('returns the same object if the summary is identical', () => {
    const before = task({ last: last('Bash pnpm test') });

    expect(withLast(before, last('Bash pnpm test'))).toBe(before);
  });

  it('does not override an earlier summary with a later one', () => {
    const before = task({
      last: last('Edit src/a.ts', '2026-12-11T00:00:09.000Z'),
    });

    expect(withLast(before, last('Bash pnpm test'))).toBe(before);
  });
});

describe('updateLast', () => {
  const last = {
    kind: 'text',
    text: 'I will check',
    at: '2026-12-11T00:00:05.000Z',
  } as const;

  it('updates only the summary of the task present in the list', () => {
    const list = [task({ id: 'a' }), task({ id: 'b' })];

    const next = updateLast(list, 'b', last);

    expect(next).toEqual([task({ id: 'a' }), task({ id: 'b', last })]);
    expect(next[0]).toBe(list[0]);
  });

  it('does not add tasks not in the list and returns the same array', () => {
    const list = [task({ id: 'a' })];

    expect(updateLast(list, 'z', last)).toBe(list);
  });

  it('returns the same array if no changes occur', () => {
    const list = [task({ id: 'a', last })];

    expect(updateLast(list, 'a', last)).toBe(list);
  });
});

describe('withoutWorkflow', () => {
  it('excludes only tasks from that workflow', () => {
    const kept = task({ id: 'b', workflow: 'daily' });
    const list = [task({ id: 'a' }), kept, task({ id: 'c' })];

    expect(withoutWorkflow(list, 'pr-review')).toEqual([kept]);
  });

  it('returns the same array when no task is present', () => {
    const list = [task({ id: 'a', workflow: 'daily' })];

    expect(withoutWorkflow(list, 'pr-review')).toBe(list);
  });
});

describe('handles assistant conversation', () => {
  const at = (second: number) =>
    new Date(Date.UTC(2026, 11, 11, 0, 0, second)).toISOString();

  it('combines records with task records by sequence and finds missing ones', () => {
    const text = (seq: number) =>
      chatEvent(seq, { kind: 'user', text: `${seq}` });
    const base = [text(1), text(2)];

    expect(mergeEvents(base, [text(2), text(3)]).map((e) => e.seq)).toEqual([
      1, 2, 3,
    ]);
    expect(hasGap([text(1), text(3)])).toBe(true);
  });

  it('orders list by most recently changed, then by most recently created, then by ID in reverse', () => {
    const list = [
      chat({ id: 'a', updatedAt: at(1), createdAt: at(0) }),
      chat({ id: 'b', updatedAt: at(3), createdAt: at(0) }),
      chat({ id: 'c', updatedAt: at(1), createdAt: at(1) }),
      chat({ id: 'd', updatedAt: at(1), createdAt: at(0) }),
    ];

    expect(list.toSorted(byRecentChat).map((item) => item.id)).toEqual([
      'b',
      'c',
      'd',
      'a',
    ]);
  });

  it('reorders chat by most recently updated after updating or adding', () => {
    const list = [
      chat({ id: 'a', updatedAt: at(5) }),
      chat({ id: 'b', updatedAt: at(3) }),
    ];

    expect(
      upsertChat(list, chat({ id: 'b', title: 'New title', updatedAt: at(9) })),
    ).toMatchObject([{ id: 'b', title: 'New title' }, { id: 'a' }]);
    expect(
      upsertChat(list, chat({ id: 'c', updatedAt: at(4) })).map((c) => c.id),
    ).toEqual(['a', 'c', 'b']);
  });

  it('ignores older chats than those in the list', () => {
    const list = [chat({ id: 'a', status: 'running', updatedAt: at(5) })];

    expect(upsertChat(list, chat({ id: 'a', updatedAt: at(1) }))).toBe(list);
  });

  it('removes the chat and returns the same array if not found', () => {
    const list = [chat({ id: 'a' }), chat({ id: 'b' })];

    expect(withoutChat(list, 'a').map((item) => item.id)).toEqual(['b']);
    expect(withoutChat(list, 'x')).toBe(list);
  });

  it('retains more recent conversations received during stream', () => {
    const fetched = [chat({ id: 'a', status: 'idle', updatedAt: at(1) })];
    const cached = [chat({ id: 'a', status: 'running', updatedAt: at(2) })];

    expect(newerRecords(fetched, cached)).toEqual(cached);
  });
});
