import { isScalar, isRecord, sameJson, parseJsonText, jsonText, schemaProperties, requiredNames } from '../json';
import type { JsonObject, JsonSchema, JsonValue } from '@yes-chef/core/api';
type SchemaFieldKind = 'string' | 'password' | 'enum' | 'number' | 'integer' | 'boolean' | 'json';

const textKinds = ['array', 'number', 'integer', 'json'] as const;
type TextFieldKind = (typeof textKinds)[number];
export const needsDraft = (kind: Control['kind']): kind is TextFieldKind => textKinds.some((key) => kind === key);

export interface SchemaField {
  name: string;
  label: string;
  hint?: string;
  required: boolean;
  kind: SchemaFieldKind;
  options?: JsonValue[];
  items?: ArrayItems;
}

export type FieldProblem =
  { code: 'number' | 'integer' | 'object' | 'array' | 'required' } | { code: 'json'; detail: string };

type FieldRead = { ok: true; value: JsonValue | undefined } | { ok: false; problem: FieldProblem };

function kindOf(property: Record<string, unknown>): SchemaFieldKind {
  if (property.format === 'password' && (property.type === undefined || property.type === 'string')) return 'password';
  if (Array.isArray(property.enum)) {
    return property.enum.length > 0 && property.enum.every(isScalar) ? 'enum' : 'json';
  }
  switch (property.type) {
    case 'string':
      return 'string';
    case 'number':
    case 'integer':
    case 'boolean':
      return property.type;
    default:
      return 'json';
  }
}

const properties = (schema?: JsonSchema) => (schema?.type === 'object' ? schemaProperties(schema) : []);

export function schemaFields(schema: JsonSchema | undefined): SchemaField[] {
  const required = requiredNames(schema);
  return properties(schema).map(([name, property]) => schemaField(name, property, required.includes(name)));
}

export function schemaField(name: string, property: JsonSchema, required: boolean): SchemaField {
  const kind = kindOf(property);
  const items = arrayItems(property);
  return {
    name,
    label: typeof property.title === 'string' && property.title.trim() !== '' ? property.title : name,
    ...(typeof property.description === 'string' && { hint: property.description }),
    required,
    kind,
    ...(kind === 'enum' && { options: property.enum as JsonValue[] }),
    ...(items && { items }),
  };
}

export function schemaDefaults(schema: JsonSchema | undefined): JsonObject {
  return Object.fromEntries(
    properties(schema).flatMap(([name, raw]) => {
      if (raw.default === undefined || raw.format === 'password') return [];
      return [[name, raw.default as JsonValue]];
    }),
  );
}

export function readFieldText(kind: TextFieldKind, text: string): FieldRead {
  const trimmed = text.trim();
  if (trimmed === '') return { ok: true, value: undefined };
  if (kind === 'json' || kind === 'array') {
    const result = parseJsonText(trimmed);
    if (result.ok && kind === 'array' && !Array.isArray(result.value)) return { ok: false, problem: { code: 'array' } };
    return result.ok ? result : { ok: false, problem: { code: 'json', detail: result.detail ?? '' } };
  }
  const value = readNumber(trimmed, kind);
  return typeof value === 'number' ? { ok: true, value } : { ok: false, problem: { code: value } };
}

function readNumber(text: string, kind: 'number' | 'integer') {
  const n = Number(text);
  if (!Number.isFinite(n)) return 'number';
  if (kind === 'integer' && !Number.isInteger(n)) return 'integer';
  return n;
}

export function fieldText(kind: TextFieldKind, value: JsonValue | undefined): string {
  return kind === 'json' || kind === 'array' ? jsonText(value) : (JSON.stringify(value) ?? '');
}

// Direct triggers read values using the same rules as settings and node inputs when submitting or editing.
export type Draft = string | boolean | string[] | undefined;
export type Control = Pick<SchemaField, 'options' | 'items'> & { kind: SchemaFieldKind | 'array' };

export function draftOf({ kind, options, items }: Control, value?: JsonValue): Draft {
  if (items) return Array.isArray(value) ? itemTexts(items, value) : undefined;
  if (kind === 'boolean') return typeof value === 'boolean' ? value : undefined;
  if (kind === 'enum') {
    const index = options?.findIndex((v) => sameJson(v, value)) ?? -1;
    return index < 0 ? '' : String(index);
  }
  if (needsDraft(kind)) return fieldText(kind, value);
  return typeof value === 'string' ? value : '';
}

export function readDraft({ kind, options, items }: Control, raw: Draft, required = false): FieldRead {
  if (items && Array.isArray(raw)) {
    const read = readItems(items, raw);
    return read.ok ? read : { ok: false, problem: { code: read.problem } };
  }
  if (typeof raw === 'boolean') return { ok: true, value: raw };
  if (typeof raw !== 'string' || (required ? raw.trim() === '' : raw === ''))
    return required ? { ok: false, problem: { code: 'required' } } : { ok: true, value: undefined };
  if (kind === 'enum') return { ok: true, value: options?.[Number(raw)] };
  if (needsDraft(kind)) return readFieldText(kind, raw);
  return { ok: true, value: raw };
}

const types = ['string', 'integer', 'number', 'boolean', 'object'] as const;
export type ArrayItems = { type: (typeof types)[number]; options?: string[] };

/** When an item cannot be safely represented in individual input fields, JSON editing is retained. */
export function arrayItems(schema: JsonSchema | undefined): ArrayItems | undefined {
  if (schema?.type !== 'array' || schema.enum) return;
  const items = schema.items;
  if (!isRecord(items) || schema.prefixItems !== undefined) return;
  const { type, enum: choices } = items;
  const known = types.find((item) => item === type);
  if (!known) return;
  if (choices === undefined) return { type: known };
  if (
    known === 'string' &&
    Array.isArray(choices) &&
    choices.length &&
    choices.every((o) => typeof o === 'string' && o !== '')
  ) {
    return { type: known, options: choices };
  }
}

const itemTexts = (items: ArrayItems, value: JsonValue[]) =>
  value.map((v) => (items.type === 'string' && typeof v === 'string' ? v : JSON.stringify(v)));

// If the data type of the existing value differs from the schema, the value remains unchanged during row editing
// and is instead stored as JSON.
export function canEditItems(items: ArrayItems, value: JsonValue | undefined): value is JsonValue[] | undefined {
  if (value === undefined) return true;
  if (!Array.isArray(value)) return false;
  const parsed = readItems(items, itemTexts(items, value));
  return parsed.ok && sameJson(parsed.value, value);
}

type ItemProblem = 'required' | 'integer' | 'number' | 'object';

export function readItems(
  items: ArrayItems,
  rows: readonly string[],
): { ok: true; value: JsonValue[] } | { ok: false; index: number; problem: ItemProblem } {
  const value: JsonValue[] = [];
  for (const [index, raw] of rows.entries()) {
    const fail = (problem: ItemProblem) => ({ ok: false as const, index, problem });
    if (items.type === 'string') {
      if (items.options && (!raw.trim() || !items.options.includes(raw))) return fail('required');
      value.push(raw);
      continue;
    }
    if (raw.trim() === '') return fail('required');
    if (items.type === 'boolean') {
      if (raw !== 'true' && raw !== 'false') return fail('required');
      value.push(raw === 'true');
    } else if (items.type === 'object') {
      const parsed = parseJsonText(raw, { object: true, required: true });
      if (!parsed.ok) return fail('object');
      value.push(parsed.value!);
    } else {
      const num = readNumber(raw, items.type);
      if (typeof num !== 'number') return fail(num);
      value.push(num);
    }
  }
  return { ok: true, value };
}
