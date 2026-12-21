import type { JsonValue } from './definition.ts';

/**
 * If the actual key containing a dot exists in the existing definition, prioritizes that key. Otherwise, reads
 * the object step by step.
 */
export function propertyKey(object: object, path: string): string {
  const dot = path.indexOf('.');
  return dot === -1 || Object.hasOwn(object, path) ? path : path.slice(0, dot);
}

/** Defines the same path rules for nodes and triggers. Does not read array indices or inherited properties. */
export function readProperty(
  value: JsonValue,
  path: string,
): { ok: true; value: JsonValue } | { ok: false; reason: 'missing' | 'not-object' } {
  for (;;) {
    if (value === null || typeof value !== 'object' || Array.isArray(value)) {
      return { ok: false, reason: 'not-object' };
    }
    const key = propertyKey(value, path);
    if (!Object.hasOwn(value, key)) return { ok: false, reason: 'missing' };
    value = value[key]!;
    if (key === path) return { ok: true, value };
    path = path.slice(key.length + 1);
  }
}
