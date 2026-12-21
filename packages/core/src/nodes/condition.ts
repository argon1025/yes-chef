import { diagnostic } from '../errors.js';
import { sameValue, defined, toText, type JsonValue } from '../json.js';
import { EMPTY_OPS, type SwitchNode, type ConditionOp } from '@yes-chef/workflow';
import { resolveRef, type Resolved, type ValueLookup } from './bindings.js';

/** Evaluate in display order. Equality without an operator is type-sensitive. */
export function selectBranch(node: SwitchNode, lookup: ValueLookup): Resolved<{ left?: JsonValue; branch: string }> {
  const found = resolveRef(node.left, lookup);
  if (!found.ok && !(found.missing && node.cases.some((c) => c.op && EMPTY_OPS.includes(c.op))))
    return { ok: false, error: found.error };
  const left = found.ok ? found.value : undefined;
  for (const { id, op, value } of node.cases) {
    if (left === undefined && !(op && EMPTY_OPS.includes(op))) continue;
    const match = op ? evaluateCondition(left, op, value) : { ok: true as const, value: sameValue(left, value) };
    if (!match.ok) return match;
    if (match.value) return { ok: true, value: defined({ left, branch: id }) };
  }
  return { ok: true, value: defined({ left, branch: 'default' }) };
}

export function evaluateCondition(
  left: JsonValue | undefined,
  op: ConditionOp,
  right: JsonValue | undefined,
): Resolved<boolean> {
  if (op === 'empty' || op === 'not-empty') {
    return { ok: true, value: isEmpty(left) === (op === 'empty') };
  }
  if (left === undefined)
    return { ok: false, error: diagnostic('CONDITION_LEFT_MISSING', 'The value to compare is missing.') };
  if (right === undefined)
    return { ok: false, error: diagnostic('CONDITION_RIGHT_MISSING', 'The comparison value is missing.') };
  const ok = (value: boolean) => ({ ok: true as const, value });
  switch (op) {
    case 'eq':
    case 'ne':
      return ok(equals(left, right) === (op === 'eq'));
    case 'contains':
    case 'not-contains': {
      if (typeof left !== 'string' && !Array.isArray(left))
        return {
          ok: false,
          error: diagnostic(
            op === 'contains' ? 'CONDITION_CONTAINS' : 'CONDITION_NOT_CONTAINS',
            `The ${op === 'contains' ? 'Contains' : 'Does not contain'} operator only supports strings and arrays. Received ${shown(left)}.`,
            { value: shown(left) },
          ),
        };
      const found = typeof left === 'string' ? left.includes(toText(right)) : left.some((item) => equals(item, right));
      return ok(found === (op === 'contains'));
    }
    case 'starts-with':
      return ok(toText(left).startsWith(toText(right)));
    case 'ends-with':
      return ok(toText(left).endsWith(toText(right)));
  }
  const a = toNumber(left);
  const b = toNumber(right);
  if (a === undefined) return { ok: false, error: invalidNumber('left', shown(left)) };
  if (b === undefined) return { ok: false, error: invalidNumber('right', shown(right)) };
  return ok({ gt: a > b, gte: a >= b, lt: a < b, lte: a <= b }[op]);
}

function invalidNumber(side: 'left' | 'right', value: string) {
  return diagnostic(
    side === 'left' ? 'CONDITION_LEFT_NUMBER' : 'CONDITION_RIGHT_NUMBER',
    `Numeric comparisons require numbers or numeric strings. The ${side} operand cannot be converted to a number: ${value}`,
    { value },
  );
}

function isEmpty(value: JsonValue | undefined): boolean {
  if (value === undefined || value === null || value === '') return true;
  if (Array.isArray(value)) return value.length === 0;
  return typeof value === 'object' && Object.keys(value).length === 0;
}

const NUMBER_TEXT = /^[+-]?(\d+(\.\d*)?|\.\d+)(e[+-]?\d+)?$/i;

function toNumber(value: JsonValue): number | undefined {
  if (typeof value === 'number') return value;
  if (typeof value !== 'string') return undefined;
  const text = value.trim();
  return NUMBER_TEXT.test(text) ? Number(text) : undefined;
}

function equals(a: JsonValue, b: JsonValue): boolean {
  if (typeof a === 'number' && typeof b === 'string') return a === toNumber(b);
  if (typeof a === 'string' && typeof b === 'number') return toNumber(a) === b;
  return sameValue(a, b);
}

function shown(value: JsonValue): string {
  const text = JSON.stringify(value);
  return text.length > 80 ? `${text.slice(0, 80)}…` : text;
}
