import { describe, expect, it } from 'vitest';
import { listState, task } from '../../test/records';
import { listRows } from './list';

const items = [
  { id: 'PR-1', title: 'Fix payment retry', data: { pr: '1' } },
  { id: 'PR-2', title: 'Clean logs', data: { pr: '2' } },
  { id: 'PR-3', title: 'Edit docs', data: { pr: '3' } },
];

describe('listRows', () => {
  it('shows only the batch operation for this trigger as an existing operation', () => {
    const rows = listRows('prs', listState({ items }), [
      task({
        trigger: {
          id: 'other',
          on: 'cron',
          selection: { mode: 'each', ids: ['PR-1'] },
        },
      }),
      task({
        trigger: {
          id: 'prs',
          on: 'cron',
          selection: { mode: 'batch' as const, ids: ['PR-2', 'PR-3'] },
        },
      }),
    ]);
    expect(rows.map((row) => row.taken)).toEqual([false, true, true]);
  });

  it('places items in order of retrieval and marks items with existing operations', () => {
    expect(
      listRows('prs', listState({ items, taken: ['PR-2'] })),
    ).toMatchObject([
      { item: items[0], taken: false },
      { item: items[1], taken: true },
      { item: items[2], taken: false },
    ]);
  });

  it('keeps IDs available when titles alone cannot distinguish two items', () => {
    const rows = listRows(
      'prs',
      listState({
        items: [
          { id: 'first', title: 'Same title', data: null },
          { id: 'second', title: 'Same title', data: 2 },
        ],
      }),
    );
    expect(rows.map((row) => row.detail)).toEqual(['first', 'second']);
  });

  it('treats operations created after receiving the list as already having operations', () => {
    const rows = listRows('prs', listState({ items, taken: ['PR-2'] }), [
      task({
        id: 'a',
        trigger: {
          id: 'prs',
          on: 'manual',
          selection: { mode: 'each', ids: ['PR-3'] },
        },
      }),
      task({ id: 'b', trigger: { id: 'manual', on: 'manual' } }),
    ]);

    expect(rows.map((row) => row.taken)).toEqual([false, true, true]);
  });

  it('shows cron-created operations under the same item ID', () => {
    const rows = listRows('prs', listState({ items }), [
      task({
        id: 'c',
        trigger: {
          id: 'prs',
          on: 'cron',
          selection: { mode: 'each', ids: ['PR-1'] },
        },
      }),
    ]);

    expect(rows.map((row) => row.taken)).toEqual([true, false, false]);
  });
});
