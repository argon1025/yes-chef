import { isScalar, sameJson } from '../../json';
/**
 * Convert text and variable chips to workflow values and back.
 *
 * Plugin inputs (`partsOf`, `bindingOf`):
 * - An empty field has no binding. Text alone is a literal, e.g. `{ value: "text" }`.
 * - A single chip is a reference, e.g. `"agent_x.summary"`.
 * - Mixed content or multiple chips form a template, e.g. `{ template: "Result: {{agent_x.summary}}" }`.
 *
 * Agent prompts (`promptParts`, `promptOf`) are plain strings unless they contain chips. Only parse placeholders in
 * explicit templates. Keep literal `{{ }}` in plain strings intact.
 *
 * Chips store references by ID and display node names. Template parsing matches Core's `workflow/template.ts`. Each
 * character and each chip occupies one position in the editor.
 */
import type { AgentNode, JsonSchema, JsonValue, NodeBinding } from '@yes-chef/core/api';
import { isTemplateBinding, parseTemplate } from '../../workflow';

export type ValuePart = { kind: 'text'; text: string } | { kind: 'ref'; ref: string };

const text = (value: string): ValuePart => ({ kind: 'text', text: value });
const chip = (ref: string): ValuePart => ({ kind: 'ref', ref });

export function normalizeParts(parts: readonly ValuePart[]): ValuePart[] {
  const result: ValuePart[] = [];
  for (const part of parts) {
    if (part.kind === 'ref') {
      result.push(chip(part.ref));
      continue;
    }
    if (part.text === '') continue;
    const last = result.at(-1);
    if (last?.kind === 'text') result[result.length - 1] = text(last.text + part.text);
    else result.push(text(part.text));
  }
  return result;
}

export function partsKey(parts: readonly ValuePart[]): string {
  return JSON.stringify(normalizeParts(parts));
}

function templateParts(template: string): ValuePart[] {
  return normalizeParts(
    parseTemplate(template).map((part) => (part.kind === 'text' ? text(part.text) : chip(part.ref))),
  );
}

export function partsOf(binding: NodeBinding | undefined): ValuePart[] | null {
  if (binding === undefined) return [];
  if (typeof binding === 'string') return [chip(binding)];
  if (isTemplateBinding(binding)) return templateParts(binding.template);
  return typeof binding.value === 'string' ? normalizeParts([text(binding.value)]) : null;
}

export function templateText(parts: readonly ValuePart[]): string {
  return parts.map((part) => (part.kind === 'text' ? part.text : `{{${part.ref}}}`)).join('');
}

export function bindingOf(parts: readonly ValuePart[]): NodeBinding | undefined {
  const normal = normalizeParts(parts);
  const [first] = normal;
  if (first === undefined) return undefined;
  if (normal.length === 1) {
    return first.kind === 'ref' ? first.ref : { value: first.text };
  }
  return { template: templateText(normal) };
}

export function slotConflict(parts: readonly ValuePart[]): boolean {
  const binding = bindingOf(parts);
  if (!isTemplateBinding(binding)) return false;
  return partsKey(partsOf(binding) ?? []) !== partsKey(parts);
}

/**
 * Agent prompt to input parts. A plain string stays a single text part even if it contains `{{ }}`. Only an explicit
 * template is split into text and chips.
 */
export function promptParts(prompt: AgentNode['prompt']): ValuePart[] {
  if (typeof prompt === 'string') return normalizeParts([text(prompt)]);
  return isTemplateBinding(prompt) ? templateParts(prompt.template) : [];
}

export function promptOf(parts: readonly ValuePart[]): AgentNode['prompt'] {
  const normal = normalizeParts(parts);
  return normal.some((part) => part.kind === 'ref')
    ? { template: templateText(normal) }
    : normal.map((part) => (part.kind === 'text' ? part.text : '')).join('');
}

export const unitsOf = (part: ValuePart) => (part.kind === 'ref' ? 1 : part.text.length);

/** Input field character count (one character or one chip per cell) */
export function partsLength(parts: readonly ValuePart[]): number {
  return parts.reduce((sum, part) => sum + unitsOf(part), 0);
}

/**
 * If a chip exists in the cell immediately after `offset`, that chip is recognized. Used when deleting a chip via
 * Backspace or Delete
 */
export function chipAt(parts: readonly ValuePart[], offset: number): string | undefined {
  let at = 0;
  for (const part of parts) {
    const units = unitsOf(part);
    if (offset < at + units) return part.kind === 'ref' ? part.ref : undefined;
    at += units;
  }
  return undefined;
}

export function spliceParts(
  parts: readonly ValuePart[],
  start: number,
  end: number,
  insert: readonly ValuePart[],
): ValuePart[] {
  const [from, to] = start <= end ? [start, end] : [end, start];
  const before: ValuePart[] = [];
  const after: ValuePart[] = [];
  let at = 0;
  for (const part of parts) {
    const units = unitsOf(part);
    const partEnd = at + units;
    if (part.kind === 'ref') {
      if (partEnd <= from) before.push(part);
      else if (at >= to) after.push(part);
    } else {
      if (at < from) before.push(text(part.text.slice(0, from - at)));
      if (partEnd > to) after.push(text(part.text.slice(Math.max(0, to - at))));
    }
    at = partEnd;
  }
  return normalizeParts([...before, ...insert, ...after]);
}

export type ValueKind = 'text' | 'number' | 'integer' | 'boolean' | 'enum' | 'json';

export function enumValues(schema: JsonSchema | undefined): JsonValue[] {
  if (!schema) return [];
  if (Array.isArray(schema.enum)) return schema.enum as JsonValue[];
  return 'const' in schema ? [schema.const as JsonValue] : [];
}

export function valueKind(schema: JsonSchema | undefined): ValueKind {
  if (schema && (Array.isArray(schema.enum) || 'const' in schema)) {
    const values = enumValues(schema);
    return values.length > 0 && values.every(isScalar) ? 'enum' : 'json';
  }
  const type = schema?.type;
  if (type === undefined) {
    // Even without specifying a format, if properties or items are provided, they are treated as objects or lists
    return schema && ('properties' in schema || 'items' in schema) ? 'json' : 'text';
  }
  if (type === 'string') return 'text';
  if (Array.isArray(type)) {
    if (type.includes('string')) return 'text';
    const first = type.find((item) => item !== 'null');
    return first === 'number' || first === 'integer' || first === 'boolean' ? first : 'json';
  }
  return type === 'number' || type === 'integer' || type === 'boolean' ? type : 'json';
}

export type FieldMode = 'compose' | 'pick' | 'fixed' | 'json' | 'template';

export function fieldMode(
  kind: ValueKind,
  schema: JsonSchema | undefined,
  binding: NodeBinding | undefined,
): FieldMode {
  if (kind === 'text') return partsOf(binding) === null ? 'json' : 'compose';
  if (binding === undefined) return 'fixed';
  if (typeof binding === 'string') return 'pick';
  if (isTemplateBinding(binding)) return 'template';
  return fitsKind(kind, schema, binding.value) ? 'fixed' : 'json';
}

export function fitsKind(kind: ValueKind, schema: JsonSchema | undefined, value: JsonValue): boolean {
  switch (kind) {
    case 'number':
    case 'integer':
      return typeof value === 'number';
    case 'boolean':
      return typeof value === 'boolean';
    case 'enum':
      return enumValues(schema).some((option) => sameJson(option, value));
    case 'json':
      return true;
    case 'text':
      return typeof value === 'string';
  }
}
