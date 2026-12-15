import { own, isRecord, requiredNames } from '../../json';
import * as forms from '../../forms/schema';
import type { JsonSchema, JsonValue } from '@yes-chef/core/api';

// name is the input field path, and key is the actual property name that may include dots.
export type FormField = Omit<forms.SchemaField, 'kind'> & { key?: string; default?: JsonValue } & (
    { kind: 'object'; children: FormField[] } | { kind: 'array' | 'string' | 'integer' | 'number' | 'boolean' | 'enum' }
  );

type InputForm = { kind: 'text' } | { kind: 'fields'; fields: FormField[]; rootArray?: boolean } | { kind: 'json' };

export type FieldValues = Record<string, forms.Draft>;
interface InputDraft {
  text: string;
  values: FieldValues;
}
export type InputProblem = forms.FieldProblem;

export const WHOLE_INPUT = '';

type InputResult = { ok: true; value: JsonValue } | { ok: false; problems: Record<string, InputProblem> };

function fieldOf(
  name: string,
  property: JsonSchema,
  required: boolean,
  used: Set<string>,
  prefix = '',
): FormField | null {
  const { kind, items, ...common } = forms.schemaField(name, property, required);
  const fallback = property.default as JsonValue | undefined;
  const base = {
    ...common,
    ...(prefix && { key: name, name: prefix + name }),
    ...(fallback !== undefined && { default: fallback }),
  };
  if (items) return forms.canEditItems(items, fallback) ? { ...base, kind: 'array', items } : null;
  if (kind !== 'json') return { ...base, kind: kind === 'password' ? 'string' : kind };
  if (property.enum !== undefined || property.const !== undefined) return null;
  const children = objectFields(property, used, prefix + name + '.');
  return children ? { ...base, kind: 'object', children } : null;
}

function objectFields(schema: JsonSchema, used = new Set<string>(), prefix = ''): FormField[] | null {
  if (schema.type !== 'object' || !isRecord(schema.properties)) return null;
  const required = requiredNames(schema);
  const fields: FormField[] = [];
  for (const [key, property] of Object.entries(schema.properties)) {
    // If there's a conflict with a nested field or a property key containing a dot, edit the original text.
    if (!key || used.has(prefix + key) || !isRecord(property)) return null;
    used.add(prefix + key);
    const field = fieldOf(key, property, required.includes(key), used, prefix);
    if (!field) return null;
    fields.push(field);
  }
  return fields.length ? fields : null;
}

export function inputForm(schema: JsonSchema | undefined): InputForm {
  if (!schema || (schema.type === 'string' && schema.enum === undefined)) {
    return { kind: 'text' };
  }
  if (schema.type === 'array') {
    const field = fieldOf(WHOLE_INPUT, schema, true, new Set());
    if (field?.items) return { kind: 'fields', fields: [field], rootArray: true };
  }
  const fields = objectFields(schema);
  return fields ? { kind: 'fields', fields } : { kind: 'json' };
}

export function initialDraft(form: InputForm): InputDraft {
  const values: FieldValues = Object.create(null);
  function fill(fields: FormField[], defaults?: JsonValue) {
    for (const field of fields) {
      const key = field.key ?? field.name;
      const fallback =
        isRecord(defaults) && Object.hasOwn(defaults, key) ? (defaults[key] as JsonValue) : field.default;
      if (field.kind === 'object') {
        values[field.name] = field.required || isRecord(fallback);
        fill(field.children, fallback);
      } else {
        const raw = forms.draftOf(field, fallback);
        if (raw !== undefined || field.kind === 'boolean') values[field.name] = raw ?? false;
      }
    }
  }
  if (form.kind === 'fields') fill(form.fields);
  return { text: '', values };
}

export function readInput(form: InputForm, draft: InputDraft): InputResult {
  if (form.kind !== 'fields') {
    if (draft.text.trim() === '') {
      return { ok: false, problems: { [WHOLE_INPUT]: { code: 'required' } } };
    }
    if (form.kind === 'text') return { ok: true, value: draft.text };
    const parsed = forms.readFieldText('json', draft.text);
    return parsed.ok
      ? { ok: true, value: parsed.value ?? null }
      : { ok: false, problems: { [WHOLE_INPUT]: parsed.problem } };
  }
  const problems: Record<string, InputProblem> = Object.create(null);
  function read(fields: FormField[]): Record<string, JsonValue> {
    const value: Record<string, JsonValue> = Object.create(null);
    for (const field of fields) {
      const key = field.key ?? field.name;
      const raw = own(draft.values, field.name);
      if (field.kind === 'object') {
        if (field.required || raw === true) value[key] = read(field.children);
        continue;
      }
      const input = typeof raw === 'string' && !raw.trim() ? undefined : raw;
      const item = forms.readDraft(field, field.kind === 'boolean' ? input === true : input, field.required);
      if (!item.ok) problems[field.name] = item.problem;
      else if (item.value !== undefined) value[key] = item.value;
    }
    return value;
  }
  const value = read(form.fields);
  return Object.keys(problems).length > 0
    ? { ok: false, problems }
    : { ok: true, value: form.rootArray ? value[WHOLE_INPUT]! : value };
}
