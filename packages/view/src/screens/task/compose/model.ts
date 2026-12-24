import type { Draft, JsonSchema, JsonValue, RunRecord } from '@yes-chef/core/api';
import { atPointer, fileValues, isFileSchema, joinPointer, resolveDraft } from '@yes-chef/workflow';
import { isRecord, own, schemaProperties, requiredNames, inputTitle, setProperty, sameJson } from '../../../json';

import { displayPath, sourceAt, findSource, matches, refKey, type Source } from '../results/source';

export function materialize(runs: RunRecord[], draft: Draft | undefined) {
  return draft && resolveDraft(draft, (ref) => findSource(runs, ref)?.value ?? null);
}

function childOf(draft: Draft | undefined, key: string | number): Draft | undefined {
  if (!draft) return;
  if ('fields' in draft) return own(draft.fields, String(key));
  if ('items' in draft) return draft.items[Number(key)];
  if ('ref' in draft) return { ref: { ...draft.ref, path: joinPointer(draft.ref.path, key) } };
  const value = atPointer(draft.value, joinPointer('', key));
  return value === undefined ? undefined : { value };
}

function fieldsOf(draft: Draft | undefined, runs: RunRecord[]) {
  if (draft && 'fields' in draft) return draft.fields;
  const value = materialize(runs, draft);
  if (!isRecord(value)) return {};
  return Object.fromEntries(Object.keys(value).map((k) => [k, childOf(draft, k)!]));
}
export function itemsOf(draft: Draft | undefined, runs: RunRecord[]): Draft[] {
  if (draft && 'items' in draft) return draft.items;
  const value = materialize(runs, draft);
  return Array.isArray(value) ? value.map((_, i) => childOf(draft, i)!) : [];
}

export type Trail = (number | string)[];
export interface Destination {
  trail: Trail;
  schema: JsonSchema;
  label: string;
  draft?: Draft;
  required: boolean;
}

export function fields(parent: Destination, runs: RunRecord[]): Destination[] {
  const { trail, schema, draft } = parent;
  const entries = fieldsOf(draft, runs);
  const needed = requiredNames(schema);
  if (isFileSchema(schema)) return [];
  return schemaProperties(schema).map(([name, sub]) => ({
    trail: [...trail, name],
    label: inputTitle(schema, name),
    schema: sub,
    draft: own(entries, name),
    required: needed.includes(name),
  }));
}

export function itemSchema(schema: JsonSchema): JsonSchema {
  return isRecord(schema.items) ? schema.items : {};
}

/** Paths in a draft are editable positions. Paths in an upstream run never change. */
export function updateDraft(
  runs: RunRecord[],
  draft: Draft | undefined,
  trail: Trail,
  next: Draft | undefined,
): Draft | undefined {
  const [head, ...rest] = trail;
  if (head === undefined) return next;
  if (typeof head === 'number') {
    const items = itemsOf(draft, runs);
    const updated = updateDraft(runs, items[head], rest, next);
    if (updated === undefined) return { items: items.toSpliced(head, 1) };
    return { items: head === items.length ? [...items, updated] : items.with(head, updated) };
  }
  const parent = fieldsOf(draft, runs);
  return { fields: setProperty(parent, head, updateDraft(runs, own(parent, head), rest, next)) };
}

// Filter the form's supported value shapes here. Core validates the complete JSON Schema on submission.
function fits(schema: JsonSchema, value: JsonValue, source?: Source): boolean {
  if (isFileSchema(schema))
    return source ? !!source.file : isRecord(value) && typeof value.id === 'string' && typeof value.path === 'string';
  if (source?.file && schema.type !== undefined) return false;
  if (Array.isArray(schema.enum) && !schema.enum.some((v) => sameJson(v, value))) return false;
  if (Object.hasOwn(schema, 'const') && !sameJson(schema.const, value)) return false;
  const kind = value === null ? 'null' : Array.isArray(value) ? 'array' : typeof value;
  const types = Array.isArray(schema.type) ? schema.type : [schema.type];
  if (schema.type !== undefined && !types.includes(kind) && !(types.includes('integer') && Number.isInteger(value)))
    return false;
  const child = (key: string | number) => source && sourceAt(source.record, joinPointer(source.ref.path, key));
  if (typeof value === 'string') {
    if (schema.pattern === '\\S' && !value.trim()) return false;
    if (typeof schema.minLength === 'number' && [...value].length < schema.minLength) return false;
    if (typeof schema.maxLength === 'number' && [...value].length > schema.maxLength) return false;
  }
  if (Array.isArray(value)) {
    if (typeof schema.minItems === 'number' && value.length < schema.minItems) return false;
    if (typeof schema.maxItems === 'number' && value.length > schema.maxItems) return false;
    return value.every((v, i) => fits(itemSchema(schema), v, child(i)));
  }
  if (isRecord(value)) {
    if (!requiredNames(schema).every((key) => Object.hasOwn(value, key))) return false;
    const props = new Map(schemaProperties(schema));
    return Object.entries(value).every(([key, v]) => {
      const field = props.get(key);
      return field ? fits(field, v as JsonValue, child(key)) : schema.additionalProperties !== false;
    });
  }
  return true;
}

export function ready(schema: JsonSchema, value: JsonValue | undefined) {
  return value !== undefined && fits(schema, value);
}

function typeMatches(schema: JsonSchema, s: Source) {
  return fits(schema, s.value, s);
}

export function accepts(dest: Destination, s: Source) {
  if (dest.schema.type !== 'array') return typeMatches(dest.schema, s);
  return (
    typeMatches(itemSchema(dest.schema), s) ||
    (Array.isArray(s.value) &&
      s.value.length > 0 &&
      typeMatches({ ...dest.schema, minItems: 0, maxItems: undefined }, s))
  );
}

// Compute membership once for the visible choices. Only the clicked choice builds a new draft.
export function selectionOptions({ schema, draft }: Destination, items: Draft[], sources: Source[]) {
  const positions = new Map<string, number>();
  items.forEach((item, i) => {
    if (!('ref' in item)) return;
    const key = refKey(item.ref);
    if (!positions.has(key)) positions.set(key, i + 1);
  });

  return sources.map((source) => {
    const { ref, value } = source;
    if (schema.type !== 'array')
      return {
        source,
        bulk: false,
        selected: !!draft && 'ref' in draft && matches(ref, draft.ref),
        disabled: false,
        order: 0,
        next: () => ({ ref }),
      };
    const group =
      Array.isArray(value) && !typeMatches(itemSchema(schema), source)
        ? value.map((_, i) => ({ runID: ref.runID, path: joinPointer(ref.path, i) }))
        : undefined;
    const refs = group ?? [ref];
    const missing = refs.filter((ref) => !positions.has(refKey(ref)));
    const selected = missing.length === 0;
    return {
      source,
      bulk: !!group,
      selected,
      order: positions.get(refKey(ref)) ?? 0,
      disabled: !selected && typeof schema.maxItems === 'number' && items.length + missing.length > schema.maxItems,
      next(): Draft {
        // Keep already selected items in their original order, including those hidden by a filter.
        if (!selected) return { items: [...items, ...missing.map((ref) => ({ ref }))] };
        const remove = new Set(refs.map(refKey));
        return { items: items.filter((item) => !('ref' in item) || !remove.has(refKey(item.ref))) };
      },
    };
  });
}

export function pathName(dest: Destination) {
  return displayPath(dest.trail) || dest.label;
}

function archivedFile(runs: RunRecord[], value: JsonValue) {
  if (!isRecord(value) || typeof value.id !== 'string') return;
  for (const run of runs) {
    const file = run.files?.find((f) => f.id === value.id);
    if (!file) continue;
    const source = sourceAt(run, file.pointer);
    if (source && sameJson(source.value, value)) return source.ref;
  }
}

export function availableFiles(runs: RunRecord[], schema: JsonSchema, value: JsonValue) {
  for (const file of fileValues(schema, value)) if (!archivedFile(runs, file.value)) return false;
  return true;
}

/** Editing text or moving an item in the JSON editor must preserve file provenance. */
export function editValue(runs: RunRecord[], schema: JsonSchema, value: JsonValue, before?: Draft): Draft {
  if (before && (!('ref' in before) || findSource(runs, before.ref)) && sameJson(materialize(runs, before), value))
    return before;
  if (isFileSchema(schema)) {
    const ref = archivedFile(runs, value);
    if (ref) return { ref };
  }
  if (Array.isArray(value)) {
    return { items: value.map((v, i) => editValue(runs, itemSchema(schema), v, childOf(before, i))) };
  }
  if (isRecord(value)) {
    const props = new Map(schemaProperties(schema));
    return {
      fields: Object.fromEntries(
        Object.entries(value).map(([name, v]) => [
          name,
          editValue(runs, props.get(name) ?? {}, v as JsonValue, childOf(before, name)),
        ]),
      ),
    };
  }
  return { value };
}
