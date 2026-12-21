import type { JsonSchema, JsonValue } from './definition.ts';

/** A JSON pointer into a single immutable execution. An empty pointer denotes the entire result. */
export type ValueRef = { runID: string; path: string };

/** The editor holds references separately from literal JSON, even for an object with a "ref" key. */
export type Draft = { value: JsonValue } | { ref: ValueRef } | { fields: Record<string, Draft> } | { items: Draft[] };

export const textAnswer: JsonSchema = { type: 'string', minLength: 1, pattern: '\\S' };

export function joinPointer(base: string, key: string | number): string {
  return base + '/' + String(key).replaceAll('~', '~0').replaceAll('/', '~1');
}

export function atPointer(root: JsonValue, path: string): JsonValue | undefined {
  if (path === '') return root;
  if (!path.startsWith('/') || /~(?![01])/.test(path)) return;
  let value: JsonValue = root;
  for (const part of path.substring(1).split('/')) {
    const key = part.replaceAll('~1', '/').replaceAll('~0', '~');
    if (typeof value !== 'object' || value === null || !Object.hasOwn(value, key)) return;
    if (Array.isArray(value)) {
      if (!/^(0|[1-9][0-9]*)$/.test(key)) return;
      value = value[Number(key)]!;
    } else value = value[key]!;
  }
  return value;
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function resolveDraft(
  draft: Draft,
  read: (ref: ValueRef, destination: string) => JsonValue,
  path = '',
): JsonValue {
  if ('ref' in draft) return read(draft.ref, path);
  if ('value' in draft) return draft.value;
  if ('items' in draft) return draft.items.map((d, i) => resolveDraft(d, read, joinPointer(path, i)));
  return Object.fromEntries(
    Object.entries(draft.fields).map(([name, d]) => [name, resolveDraft(d, read, joinPointer(path, name))]),
  );
}

export function schemaFields(schema: JsonSchema): [string, JsonSchema][] {
  return isRecord(schema.properties)
    ? Object.entries(schema.properties).filter((e): e is [string, JsonSchema] => isRecord(e[1]))
    : [];
}

export function defaultDraft(schema: JsonSchema): Draft | undefined {
  if (schema.default !== undefined) return { value: schema.default as JsonValue };
  if (schema.type !== 'object') return;
  const fields = Object.fromEntries(
    schemaFields(schema).flatMap(([key, sub]) => {
      const d = defaultDraft(sub);
      return d ? [[key, d]] : [];
    }),
  );
  return Object.keys(fields).length ? { fields } : undefined;
}
