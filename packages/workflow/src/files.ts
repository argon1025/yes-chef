import type { JsonSchema, JsonValue } from './definition.ts';
import { isRecord, joinPointer, schemaFields } from './values.ts';

export const FILE_KIND = 'x-yes-chef-type';

/** Total size of the files sent with one message or task. */
export const MAX_ATTACHMENT_BYTES = 50 * 1024 * 1024;

/** File identity belongs to the store. Producers only supply a path and an optional label. */
export function fileSchema(): JsonSchema {
  return {
    type: 'object',
    [FILE_KIND]: 'file',
    properties: {
      id: { type: 'string', readOnly: true },
      path: { type: 'string', minLength: 1 },
      name: { type: 'string' },
    },
    required: ['id', 'path'],
    additionalProperties: false,
  };
}

export function isFileSchema(s: unknown): s is JsonSchema & { 'x-yes-chef-type': 'file' } {
  return isRecord(s) && s[FILE_KIND] === 'file';
}

export function hasFiles(schema: JsonSchema): boolean {
  return (
    isFileSchema(schema) ||
    schemaFields(schema).some(([, sub]) => hasFiles(sub)) ||
    (isRecord(schema.items) && hasFiles(schema.items))
  );
}

export function producerSchema(schema: JsonSchema): JsonSchema {
  if (isFileSchema(schema)) {
    return {
      type: 'object',
      properties: { path: { type: 'string', minLength: 1 }, name: { type: 'string' } },
      required: ['path'],
      additionalProperties: false,
    };
  }
  const result = { ...schema };
  if (isRecord(schema.items)) result.items = producerSchema(schema.items);
  if (isRecord(schema.properties))
    result.properties = Object.fromEntries(
      Object.entries(schema.properties).map(([k, s]) => [k, isRecord(s) ? producerSchema(s) : s]),
    );
  return result;
}

export function* fileValues(
  schema: JsonSchema,
  value: JsonValue,
  path = '',
): Generator<{ path: string; value: JsonValue }> {
  if (isFileSchema(schema)) {
    yield { path, value };
  } else if (Array.isArray(value) && isRecord(schema.items)) {
    for (const [i, item] of value.entries()) yield* fileValues(schema.items, item, joinPointer(path, i));
  } else if (typeof value === 'object' && value && !Array.isArray(value)) {
    for (const [k, sub] of schemaFields(schema))
      if (Object.hasOwn(value, k)) yield* fileValues(sub, value[k]!, joinPointer(path, k));
  }
}
