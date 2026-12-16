import { describe, expect, it } from 'vitest';
import type {
  ItemSource,
  ListItem,
  TriggerDefinition,
} from '../workflow/types.js';
import { CoreError } from '../errors.js';
import {
  fixedItems,
  itemInput,
  newItems,
  parseItems,
  selectItems,
  sourceKey,
} from './items.js';

describe('selectItems', () => {
  const list = fixedItems(['a', 'b', 'c']);
  it('Returns list items in selected order', () => {
    expect(selectItems(list, ['c', 'a'])).toEqual([list[2], list[0]]);
  });
  it('Rejects entire selection when any item is not in the list', () => {
    expect(() => selectItems(list, ['a', 'x'])).toThrowError(
      expect.objectContaining({ code: 'NOT_FOUND' }),
    );
  });
});

describe('itemInput', () => {
  const trigger = (
    more: Partial<TriggerDefinition> = {},
  ): TriggerDefinition => ({
    id: 'issues',
    on: 'manual',
    from: { use: 'jira/my-issues' },
    ...more,
  });
  const item: ListItem = {
    id: 'PAY-12',
    title: 'Fix payment retry',
    data: { key: 'PAY-12', url: 'https://jira/PAY-12', labels: ['bug'] },
  };

  it('Pulls nested source properties using the same path rule', () => {
    expect(
      itemInput(trigger({ input: 'item.author.name' }), {
        ...item,
        data: { author: { name: 'Alex' } },
      }),
    ).toBe('Alex');
  });

  it('returns data unchanged when no connection exists', () => {
    expect(itemInput(trigger(), item)).toEqual(item.data);
  });

  it('returns a single connection from input', () => {
    expect(itemInput(trigger({ input: 'item.url' }), item)).toBe(
      'https://jira/PAY-12',
    );
    expect(itemInput(trigger({ input: 'item' }), item)).toEqual(item.data);
    expect(itemInput(trigger({ input: { value: 'Fixed' } }), item)).toBe(
      'Fixed',
    );
  });

  it('returns connections per property as an object', () => {
    expect(
      itemInput(
        trigger({
          inputs: {
            issue: 'item.key',
            labels: 'item.labels',
            whole: 'item',
            repo: { value: { name: 'web' } },
          },
        }),
        item,
      ),
    ).toEqual({
      issue: 'PAY-12',
      labels: ['bug'],
      whole: item.data,
      repo: { name: 'web' },
    });
  });

  it('returns value even if property is null or false', () => {
    const empty: ListItem = {
      id: 'a',
      title: 'a',
      data: { x: null, y: false },
    };

    expect(
      itemInput(trigger({ inputs: { x: 'item.x', y: 'item.y' } }), empty),
    ).toEqual({ x: null, y: false });
  });

  describe('rejects with INVALID when connection cannot be extracted', () => {
    const reject = (more: Partial<TriggerDefinition>, target = item) => {
      try {
        itemInput(trigger(more), target);
      } catch (error) {
        expect(error).toBeInstanceOf(CoreError);
        return {
          code: (error as CoreError).code,
          message: (error as Error).message,
        };
      }
      throw new Error('Expected a rejection.');
    };

    it('keeps reference pointing to non-item', () => {
      for (const ref of ['input.pr', 'n1.summary', 'items', 'item.', '']) {
        expect(reject({ input: ref })).toEqual({
          code: 'INVALID',
          message: expect.stringContaining(JSON.stringify(ref)),
        });
      }
    });

    it('keeps property not present in data', () => {
      expect(reject({ input: 'item.title' })).toEqual({
        code: 'INVALID',
        message: expect.stringContaining('missing property "title"'),
      });
    });

    it('ignores inherited properties when reading item data', () => {
      expect(reject({ input: 'item.toString' })).toMatchObject({
        code: 'INVALID',
      });
    });

    it('keeps property reference when data is not an object', () => {
      for (const data of ['PR-1', 3, null, ['a']]) {
        expect(
          reject({ input: 'item.key' }, { id: 'a', title: 'a', data }),
        ).toEqual({
          code: 'INVALID',
          message: expect.stringContaining('not an object'),
        });
      }
    });

    it('keeps which input the connection belongs to', () => {
      expect(reject({ inputs: { issue: 'item.key', pr: 'item.pr' } })).toEqual({
        code: 'INVALID',
        message: expect.stringMatching(/^Input "pr": /),
      });
    });
  });
});

describe('parseItems', () => {
  it('returns an array of items with id title and data properties', () => {
    expect(
      parseItems([
        {
          id: 'PR-1234',
          title: 'Fix payment retry',
          data: { pr: 'https://…' },
        },
        { id: 'PR-1235', title: 'Clean logs', data: 'PR-1235' },
      ]),
    ).toEqual({
      ok: true,
      items: [
        {
          id: 'PR-1234',
          title: 'Fix payment retry',
          data: { pr: 'https://…' },
        },
        { id: 'PR-1235', title: 'Clean logs', data: 'PR-1235' },
      ],
    });
  });

  it('keeps an empty array as a list with no items', () => {
    expect(parseItems([])).toEqual({ ok: true, items: [] });
  });

  it('converts number id to string', () => {
    expect(parseItems([{ id: 1234, title: 'Issue', data: 1234 }])).toEqual({
      ok: true,
      items: [{ id: '1234', title: 'Issue', data: 1234 }],
    });
  });

  it('keeps id as title if title is missing or empty', () => {
    expect(
      parseItems([
        { id: 'a', data: null },
        { id: 'b', title: '', data: null },
        { id: 'c', title: '  ', data: null },
        { id: 7, title: null, data: null },
      ]),
    ).toEqual({
      ok: true,
      items: [
        { id: 'a', title: 'a', data: null },
        { id: 'b', title: 'b', data: null },
        { id: 'c', title: 'c', data: null },
        { id: '7', title: '7', data: null },
      ],
    });
  });

  it('accepts any JSON value for data', () => {
    const values = [null, false, 0, '', [], {}, [1, { a: 'b' }]];
    const result = parseItems(
      values.map((data, index) => ({ id: `i${index}`, data })),
    );

    expect(result.ok && result.items.map((item) => item.data)).toEqual(values);
  });

  describe('throws error', () => {
    const errorOf = (value: unknown) => {
      const result = parseItems(value);
      return result.ok ? null : result.error.message;
    };

    it('throws error if not an array', () => {
      for (const value of [undefined, null, 'List', 3, { id: 'a', data: 1 }]) {
        expect(errorOf(value)).toBe('The list must be an array of items.');
      }
    });

    it('reports which item index if item is not an object', () => {
      for (const item of [null, 'a', 1, ['a']]) {
        expect(errorOf([{ id: 'a', data: 1 }, item])).toBe(
          'Item at index 1 (zero-based): Each item must be an object.',
        );
      }
    });

    it('throws error if id is missing empty or not string or number', () => {
      for (const id of [undefined, '', '  ', true, null, {}, Number.NaN]) {
        expect(errorOf([{ id, data: 1 }])).toBe(
          'Item at index 0 (zero-based): id must be a nonempty string or a number.',
        );
      }
    });

    it('throws error if title is not a string', () => {
      expect(errorOf([{ id: 'a', title: 3, data: 1 }])).toBe(
        'Item at index 0 (zero-based): title must be a string.',
      );
    });

    it('returns an error when data is missing', () => {
      expect(errorOf([{ id: 'a', title: 'Title' }])).toBe(
        'Item at index 0 (zero-based): Missing data.',
      );
    });

    it('does not accept `input` in place of `data`', () => {
      expect(errorOf([{ id: 'a', input: { pr: 1 } }])).toBe(
        'Item at index 0 (zero-based): Missing data.',
      );
    });

    it('keeps track of which item conflicts when id duplicates', () => {
      expect(
        errorOf([
          { id: 'a', data: 1 },
          { id: 'b', data: 2 },
          { id: 'a', data: 3 },
        ]),
      ).toBe(
        'Item at index 2 (zero-based): Duplicate id "a" first seen at index 0.',
      );
    });

    it('keeps track of id conflicts when converted to text and matches', () => {
      expect(
        errorOf([
          { id: 12, data: 1 },
          { id: '12', data: 2 },
        ]),
      ).toBe(
        'Item at index 1 (zero-based): Duplicate id "12" first seen at index 0.',
      );
    });
  });
});

describe('fixedItems', () => {
  it('keeps one value per item and text remains as ID and title', () => {
    expect(fixedItems(['web', 'api'])).toEqual([
      { id: 'web', title: 'web', data: 'web' },
      { id: 'api', title: 'api', data: 'api' },
    ]);
  });

  it('keeps JSON-formatted text as ID and title, and data as original value', () => {
    expect(fixedItems([3, null, true, [1, 'a'], { repo: 'docs' }])).toEqual([
      { id: '3', title: '3', data: 3 },
      { id: 'null', title: 'null', data: null },
      { id: 'true', title: 'true', data: true },
      { id: '[1,"a"]', title: '[1,"a"]', data: [1, 'a'] },
      {
        id: '{"repo":"docs"}',
        title: '{"repo":"docs"}',
        data: { repo: 'docs' },
      },
    ]);
  });

  it('keeps empty list with no items', () => {
    expect(fixedItems([])).toEqual([]);
  });
});

describe('sourceKey', () => {
  it('computes the same source key regardless of property order', () => {
    const a: ItemSource = {
      use: 'jira/my-issues',
      profile: 'profile_1',
      params: { project: 'PAY', filter: { mine: true, open: true } },
    };
    const b: ItemSource = {
      params: { filter: { open: true, mine: true }, project: 'PAY' },
      profile: 'profile_1',
      use: 'jira/my-issues',
    };

    expect(sourceKey(a)).toBe(sourceKey(b));
  });

  it('keeps empty settings when source configuration is missing', () => {
    expect(sourceKey({ use: 'jira/my-issues' })).toBe(
      sourceKey({ use: 'jira/my-issues', params: {} }),
    );
  });

  it('keeps different value when source differs', () => {
    const keys = [
      { use: 'jira/my-issues' },
      { use: 'jira/my-issues', params: { project: 'PAY' } },
      { use: 'jira/my-issues', profile: 'profile_2' },
      { use: 'jira/all-issues' },
      { values: ['a', 'b'] },
      { values: ['b', 'a'] },
      { agent: { prompt: 'Find PRs', agent: 'claude', model: 'sonnet' } },
      { agent: { prompt: 'Find issues', agent: 'claude', model: 'sonnet' } },
      { agent: { prompt: 'Find PRs', agent: 'codex', model: 'sonnet' } },
    ].map((from: ItemSource) => sourceKey(from));

    expect(new Set(keys).size).toBe(keys.length);
  });
});

describe('newItems', () => {
  const items = ['a', 'b', 'c', 'd'].map((id) => ({ id, title: id, data: id }));

  it('returns empty list when no baseline is provided', () => {
    expect(newItems(items, undefined, new Set())).toEqual([]);
  });

  it('returns item not in previous list and not in created task', () => {
    expect(
      newItems(items, ['a', 'x'], new Set(['c'])).map((item) => item.id),
    ).toEqual(['b', 'd']);
  });

  it('returns all items with no task when baseline is empty list', () => {
    expect(newItems(items, [], new Set(['d'])).map((item) => item.id)).toEqual([
      'a',
      'b',
      'c',
    ]);
  });
});
