import { describe, expect, it } from 'vitest';
import type { SwitchNode, ConditionOp } from '@yes-chef/workflow';
import type { JsonValue } from '../json.js';
import type { NodeResult, ValueLookup } from './bindings.js';
import { evaluateCondition, selectBranch } from './condition.js';

/** Returns a judgment if a match is found. otherwise, returns `undefined`. */
function check(
  left: JsonValue | undefined,
  op: ConditionOp,
  right?: JsonValue,
): boolean | undefined {
  const resolved = evaluateCondition(left, op, right);
  return resolved.ok ? resolved.value : undefined;
}

function errorOf(
  left: JsonValue | undefined,
  op: ConditionOp,
  right?: JsonValue,
): string | undefined {
  const resolved = evaluateCondition(left, op, right);
  return resolved.ok ? undefined : resolved.error.message;
}

describe('evaluateCondition', () => {
  describe('eq', () => {
    it('keeps true if values are the same', () => {
      expect(check('me', 'eq', 'me')).toBe(true);
      expect(check(true, 'eq', true)).toBe(true);
      expect(check(null, 'eq', null)).toBe(true);
      expect(check(3, 'eq', 3)).toBe(true);
    });

    it('keeps false if values differ', () => {
      expect(check('me', 'eq', 'you')).toBe(false);
      expect(check(true, 'eq', false)).toBe(false);
    });

    it('compares numbers and text that can be read as numbers as numbers', () => {
      expect(check(5, 'eq', '5')).toBe(true);
      expect(check('5', 'eq', 5)).toBe(true);
      expect(check(-1.5, 'eq', '-1.5')).toBe(true);
      expect(check(5, 'eq', '5.0')).toBe(true);
      expect(check(5, 'eq', ' 5 ')).toBe(true);
      expect(check(5, 'eq', '6')).toBe(false);
      expect(check(0, 'eq', '')).toBe(false);
      expect(check(5, 'eq', 'five')).toBe(false);
    });

    it('keeps different if types differ and neither is a number', () => {
      expect(check('5', 'eq', '5.0')).toBe(false);
      expect(check(true, 'eq', 'true')).toBe(false);
      expect(check(null, 'eq', 0)).toBe(false);
      expect(check(null, 'eq', '')).toBe(false);
      expect(check([], 'eq', {})).toBe(false);
      expect(check(null, 'eq', {})).toBe(false);
      expect(check(1, 'eq', true)).toBe(false);
    });

    it('compares objects depth-first regardless of property order', () => {
      expect(
        check({ a: 1, b: { c: [1, 2], d: null } }, 'eq', {
          b: { d: null, c: [1, 2] },
          a: 1,
        }),
      ).toBe(true);
      expect(
        check({ a: 1, b: { c: [1, 2] } }, 'eq', { a: 1, b: { c: [1, 3] } }),
      ).toBe(false);
    });

    it('reads numbers only for comparing two values and not for inside objects or arrays', () => {
      expect(check({ n: 5 }, 'eq', { n: '5' })).toBe(false);
      expect(check([5], 'eq', ['5'])).toBe(false);
    });

    it('objects with different numbers of properties are different', () => {
      expect(check({ a: 1 }, 'eq', { a: 1, b: 2 })).toBe(false);
      expect(check({ a: 1, b: 2 }, 'eq', { a: 1 })).toBe(false);
      expect(check({ a: 1 }, 'eq', { b: 1 })).toBe(false);
    });

    it('arrays must be equal in order and length', () => {
      expect(check([1, 2], 'eq', [1, 2])).toBe(true);
      expect(check([1, 2], 'eq', [2, 1])).toBe(false);
      expect(check([1, 2], 'eq', [1, 2, 3])).toBe(false);
      expect(check([1, 2, 3], 'eq', [1, 2])).toBe(false);
    });
  });

  describe('ne', () => {
    it('opposite of eq', () => {
      expect(check('me', 'ne', 'you')).toBe(true);
      expect(check('me', 'ne', 'me')).toBe(false);
      expect(check(1, 'ne', '1')).toBe(false);
      expect(check(1, 'ne', '2')).toBe(true);
      expect(check(true, 'ne', 'true')).toBe(true);
      expect(check({ a: [1] }, 'ne', { a: [1] })).toBe(false);
    });
  });

  describe('contains, not-contains', () => {
    it('if left is text, checks if right is contained within it', () => {
      expect(check('LGTM, Approved', 'contains', 'Approve')).toBe(true);
      expect(check('LGTM', 'contains', 'Reject')).toBe(false);
      expect(check('LGTM', 'not-contains', 'Reject')).toBe(true);
      expect(check('LGTM, Approved', 'not-contains', 'Approve')).toBe(false);
    });

    it('if left is text, and right is not text, converts right to one-line JSON text for matching', () => {
      expect(check('3 errors', 'contains', 3)).toBe(true);
      expect(check('passed: true', 'contains', true)).toBe(true);
      expect(check('3 errors', 'contains', 4)).toBe(false);
      expect(check('Value: {"a":1}', 'contains', { a: 1 })).toBe(true);
      expect(check('Value: null', 'not-contains', null)).toBe(false);
    });

    it('if left is an array, checks for presence of identical items using eq rules', () => {
      expect(check(['bug', 'ui'], 'contains', 'ui')).toBe(true);
      expect(check(['bug', 'ui'], 'contains', 'u')).toBe(false);
      expect(check(['bug', 'ui'], 'not-contains', 'u')).toBe(true);
      expect(check(['bug', 'ui'], 'not-contains', 'ui')).toBe(false);
      // Since the editor stores comparison values as text, numeric items can also be searched as text.
      expect(check([1, 2], 'contains', '1')).toBe(true);
      expect(check(['1', '2'], 'contains', 2)).toBe(true);
      expect(check([1, 2], 'contains', '3')).toBe(false);
      expect(check([true], 'contains', 'true')).toBe(false);
      expect(
        check([{ id: 1, tags: ['a'] }], 'contains', { tags: ['a'], id: 1 }),
      ).toBe(true);
    });

    it('displays the name of the failed operator in English', () => {
      expect(evaluateCondition(123, 'contains', 'a')).toEqual({
        ok: false,
        error: expect.objectContaining({
          message:
            'The Contains operator only supports strings and arrays. Received 123.',
        }),
      });
      expect(evaluateCondition(123, 'not-contains', 'a')).toEqual({
        ok: false,
        error: expect.objectContaining({
          message:
            'The Does not contain operator only supports strings and arrays. Received 123.',
        }),
      });
    });

    it('if left is neither a string nor an array, no match is possible and results in execution error', () => {
      for (const left of [{ a: 1 }, 123, null, true]) {
        for (const op of ['contains', 'not-contains'] as const) {
          expect(errorOf(left, op, 'a')).toBe(
            `The ${op === 'contains' ? 'Contains' : 'Does not contain'} operator only supports strings and arrays. Received ${JSON.stringify(left)}.`,
          );
        }
      }
    });
  });

  describe('starts-with, ends-with', () => {
    it('checks if text starts or ends with the given text', () => {
      expect(check('feat: login', 'starts-with', 'feat:')).toBe(true);
      expect(check('feat: login', 'starts-with', 'fix:')).toBe(false);
      expect(check('report.md', 'ends-with', '.md')).toBe(true);
      expect(check('report.md', 'ends-with', '.txt')).toBe(false);
    });

    it('converts non-text values to single-line JSON string on both sides', () => {
      expect(check(42, 'starts-with', '4')).toBe(true);
      expect(check(42, 'ends-with', 2)).toBe(true);
      expect(check({ a: 1 }, 'starts-with', '{"a"')).toBe(true);
      expect(check(['x', 'y'], 'ends-with', '"y"]')).toBe(true);
      expect(check(null, 'starts-with', 'nu')).toBe(true);
      expect(check(true, 'ends-with', 'false')).toBe(false);
    });
  });

  describe('gt, gte, lt, lte', () => {
    it('compares numeric values', () => {
      expect(check(3, 'gt', 2)).toBe(true);
      expect(check(2, 'gt', 2)).toBe(false);
      expect(check(2, 'gte', 2)).toBe(true);
      expect(check(1, 'gte', 2)).toBe(false);
      expect(check(1, 'lt', 2)).toBe(true);
      expect(check(2, 'lt', 2)).toBe(false);
      expect(check(2, 'lte', 2)).toBe(true);
      expect(check(3, 'lte', 2)).toBe(false);
    });

    it('parses text that can be read as numbers and compares as numbers', () => {
      expect(check(10, 'gt', '9')).toBe(true);
      expect(check('10', 'gt', '9')).toBe(true);
      expect(check('-1.5', 'lt', 0)).toBe(true);
      expect(check(' 42\n', 'gte', '42')).toBe(true);
      expect(check('1e3', 'gt', '999')).toBe(true);
      expect(check('.5', 'lt', '0.6')).toBe(true);
    });

    it('cannot match values that cannot be parsed as numbers, results in runtime error', () => {
      expect(errorOf('abc', 'gt', 1)).toBe(
        'Numeric comparisons require numbers or numeric strings. The left operand cannot be converted to a number: "abc"',
      );
      expect(errorOf(1, 'lt', 'abc')).toBe(
        'Numeric comparisons require numbers or numeric strings. The right operand cannot be converted to a number: "abc"',
      );
      for (const value of [
        true,
        null,
        [1],
        { n: 1 },
        '1,000',
        '0x10',
        '5 USD',
      ]) {
        expect(errorOf(value, 'gte', 1)).toContain('The left operand');
      }
    });

    it('text consisting only of empty string and whitespace is not a number', () => {
      expect(errorOf('', 'gt', 0)).toContain(
        'The left operand cannot be converted to a number: ""',
      );
      expect(errorOf('  ', 'lte', 0)).toContain('The left operand');
      expect(errorOf(0, 'gt', '')).toContain(
        'The right operand cannot be converted to a number: ""',
      );
    });

    it('when value in context is too long, truncates to the beginning', () => {
      const long = { text: 'x'.repeat(200) };
      const error = errorOf(long, 'gt', 1)!;
      expect(error).toContain(`${JSON.stringify(long).slice(0, 80)}…`);
      expect(error).not.toContain(JSON.stringify(long));
    });
  });

  describe('empty, not-empty', () => {
    it('when property is missing or null "", [], {}, it is empty', () => {
      for (const value of [undefined, null, '', [], {}]) {
        expect(check(value, 'empty')).toBe(true);
        expect(check(value, 'not-empty')).toBe(false);
      }
    });

    it('0 and false, empty text, arrays or objects with values are not empty', () => {
      for (const value of [0, false, ' ', 'a', [null], { a: null }]) {
        expect(check(value, 'empty')).toBe(false);
        expect(check(value, 'not-empty')).toBe(true);
      }
    });
  });

  it('when comparison value is required for operation, missing value or comparison value results in runtime error', () => {
    expect(errorOf(undefined, 'eq', 1)).toBe(
      'The value to compare is missing.',
    );
    expect(errorOf(1, 'gt')).toBe('The comparison value is missing.');
  });
});

describe('selectBranch', () => {
  /**
   * n1 is an object result, n2 is a text result, n3 is a skipped execution, m1 is a node that does not produce
   * results.
   */
  const results: Record<string, NodeResult> = {
    n1: { status: 'done', value: { title: 'Fix a bug', tags: [], count: 0 } },
    n2: { status: 'done', value: 'Review text' },
    n3: { status: 'not-run' },
    m1: { status: 'no-result' },
  };
  const lookup: ValueLookup = {
    input: { pr: 'PR-1' },
    result: (id) => results[id] ?? { status: 'not-run' },
    name: (id) => `${id} node`,
  };
  const node = (
    left: string,
    op: ConditionOp,
    right?: JsonValue,
  ): SwitchNode => ({
    id: 'c1',
    type: 'switch',
    name: 'Condition',
    left,
    cases: [{ id: 'match', op, ...(right !== undefined && { value: right }) }],
  });

  it("uses previous node's a.b property and nested trigger property as condition", () => {
    const data: ValueLookup = {
      ...lookup,
      input: { issue: { done: false } },
      result: () => ({ status: 'done', value: { a: { b: 12 } } }),
    };
    expect(selectBranch(node('n1.a.b', 'eq', 12), data)).toEqual({
      ok: true,
      value: { left: 12, branch: 'match' },
    });
    expect(selectBranch(node('input.issue.done', 'eq', true), data)).toEqual({
      ok: true,
      value: { left: false, branch: 'default' },
    });
    expect(selectBranch(node('n1.a.missing', 'empty'), data)).toMatchObject({
      ok: true,
      value: { branch: 'match' },
    });
    expect(selectBranch(node('n1.a.missing', 'eq', 0), data)).toMatchObject({
      ok: false,
    });
  });

  it('returns a value and a judgment', () => {
    expect(selectBranch(node('n1.title', 'contains', 'bug'), lookup)).toEqual({
      ok: true,
      value: { left: 'Fix a bug', branch: 'match' },
    });
    expect(selectBranch(node('n1.count', 'empty'), lookup)).toEqual({
      ok: true,
      value: { left: 0, branch: 'default' },
    });
    expect(selectBranch(node('n1.tags', 'empty'), lookup)).toEqual({
      ok: true,
      value: { left: [], branch: 'match' },
    });
  });

  it('treats a missing property as empty', () => {
    expect(selectBranch(node('n1.reviewer', 'empty'), lookup)).toEqual({
      ok: true,
      value: { branch: 'match' },
    });
    expect(selectBranch(node('n1.reviewer', 'not-empty'), lookup)).toEqual({
      ok: true,
      value: { branch: 'default' },
    });
    expect(selectBranch(node('input.label', 'empty'), lookup)).toEqual({
      ok: true,
      value: { branch: 'match' },
    });
  });

  it('other operations throw an execution error when properties are absent', () => {
    for (const op of ['eq', 'ne', 'contains', 'starts-with', 'gt'] as const) {
      expect(selectBranch(node('n1.reviewer', op, 'me'), lookup)).toEqual({
        ok: false,
        error: expect.objectContaining({
          message:
            'Reference "n1 node.reviewer" points to a missing property "reviewer" in the result of node "n1 node".',
        }),
      });
    }
  });

  it('empty not-empty throw an execution error when pointing to an unexecuted node', () => {
    for (const op of ['empty', 'not-empty'] as const) {
      expect(selectBranch(node('n3.title', op), lookup)).toEqual({
        ok: false,
        error: expect.objectContaining({
          message:
            'Reference "n3 node.title" has no value because node "n3 node" has not run.',
        }),
      });
      expect(selectBranch(node('n3', op), lookup)).toMatchObject({
        ok: false,
      });
      expect(selectBranch(node('m1', op), lookup)).toMatchObject({
        ok: false,
        error: expect.objectContaining({
          message: expect.stringContaining('produces no result'),
        }),
      });
    }
  });

  it('empty not-empty throw an execution error when pointing to a property of text result', () => {
    for (const op of ['empty', 'not-empty'] as const) {
      expect(selectBranch(node('n2.title', op), lookup)).toEqual({
        ok: false,
        error: expect.objectContaining({
          message:
            'Cannot read property "title" in reference "n2 node.title" because the result of node "n2 node" is not an object.',
        }),
      });
    }
  });

  it('fails with the reason for mismatch', () => {
    expect(selectBranch(node('n1.title', 'gt', '3'), lookup)).toEqual({
      ok: false,
      error: expect.objectContaining({
        message:
          'Numeric comparisons require numbers or numeric strings. The left operand cannot be converted to a number: "Fix a bug"',
      }),
    });
  });
});
