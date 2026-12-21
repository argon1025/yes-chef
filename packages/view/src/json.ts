import type { JsonSchema, JsonValue } from '@yes-chef/core/api';

// Node ID and plugin properties can also include names like __proto__ or constructor.
export function own<T>(object: Readonly<Record<string, T>> | undefined, key: string): T | undefined {
  return object && Object.hasOwn(object, key) ? object[key] : undefined;
}

export const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

export const isScalar = (value: unknown) => value === null || ['string', 'number', 'boolean'].includes(typeof value);

const properties = (schema?: JsonSchema) => (isRecord(schema?.properties) ? schema.properties : {});
export const propertyNames = (schema?: JsonSchema) => Object.keys(properties(schema));

export function requiredNames(schema?: JsonSchema): string[] {
  return Array.isArray(schema?.required)
    ? schema.required.filter((name): name is string => typeof name === 'string')
    : [];
}

export function propertySchema(schema: JsonSchema | undefined, name: string): JsonSchema | undefined {
  const property = own(properties(schema), name);
  return isRecord(property) ? property : undefined;
}

export const isMultiline = (schema?: JsonSchema) => schema?.['x-multiline'] === true && schema.format !== 'password';

export function inputTitle(schema: JsonSchema | undefined, name: string) {
  const title = propertySchema(schema, name)?.title;
  return typeof title === 'string' && title.trim() ? title.trim() : name;
}

// Boolean schema preserves the property name. It displays the original text unchanged, omitting only
// display-related information.
export function schemaProperties(schema?: JsonSchema): [string, JsonSchema][] {
  return Object.entries(properties(schema)).map(([name, property]) => [name, isRecord(property) ? property : {}]);
}

export const isObjectSchema = (schema: JsonSchema) => schema.type === 'object' || isRecord(schema.properties);

// JSON properties can conflict with prototypes. Dynamic keys are converted into own properties of a new object.
export function setProperty<T>(object: Record<string, T>, name: string, value: T | undefined): Record<string, T> {
  if (value !== undefined) return { ...object, [name]: value };
  const next = { ...object };
  delete next[name];
  return next;
}

type JsonProblem = 'empty' | 'syntax' | 'object';

type ParsedJson = { ok: true; value: JsonValue | undefined } | { ok: false; problem: JsonProblem; detail?: string };

/**
 * Reads minimal text as a JSON value. If empty, it indicates the value is absent (`required` would be an issue).
 * If an object, it must conform to JSON Schema requirements.
 */
export function parseJsonText(
  text: string,
  { object = false, required = false }: { object?: boolean; required?: boolean } = {},
): ParsedJson {
  if (text.trim() === '') {
    return required ? { ok: false, problem: 'empty' } : { ok: true, value: undefined };
  }
  let value: JsonValue;
  try {
    value = JSON.parse(text) as JsonValue;
  } catch (error) {
    return { ok: false, problem: 'syntax', detail: error instanceof Error ? error.message : String(error) };
  }
  if (object && !isRecord(value)) {
    return { ok: false, problem: 'object' };
  }
  return { ok: true, value };
}

export const jsonText = (value: unknown) => JSON.stringify(value, null, 2) ?? '';
export const displayValue = (value: unknown) => (typeof value === 'string' ? value : jsonText(value));

export function sameJson(a: unknown, b: unknown): boolean {
  return a === b || JSON.stringify(a) === JSON.stringify(b);
}
