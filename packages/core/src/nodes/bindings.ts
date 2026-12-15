import { parseTemplate } from '../workflow/template.js';
import { describeRef, isBuiltinRef, isLiteral, isTemplate, parseRef, readProperty } from '../workflow/refs.js';
import { INPUT_REF, type AgentNode, type BuiltinRef, type NodeBinding } from '../workflow/types.js';
import { toText, type JsonValue } from '../json.js';

export type NodeResult = { status: 'done'; value: JsonValue } | { status: 'no-result' } | { status: 'not-run' };

export interface ValueLookup {
  input: JsonValue;
  builtins?: Readonly<Record<BuiltinRef, string | undefined>>;
  result(nodeId: string): NodeResult;
  name(nodeId: string): string;
}

export type Resolved<T = JsonValue> = { ok: true; value: T } | { ok: false; error: string };

type RefResolved = { ok: true; value: JsonValue } | { ok: false; error: string; missing?: true };

export function resolveRef(ref: string, lookup: ValueLookup): RefResolved {
  if (ref.startsWith('$')) {
    const value = isBuiltinRef(ref) ? lookup.builtins?.[ref] : undefined;
    return value === undefined ? { ok: false, error: `Unknown built-in variable: ${ref}` } : { ok: true, value };
  }
  const parsed = parseRef(ref);
  if (parsed === null) {
    return { ok: false, error: `Invalid reference syntax: "${ref}".` };
  }
  const { source, property } = parsed;
  const shown = describeRef(parsed, (id) => lookup.name(id));
  const fromInput = source === INPUT_REF;
  let whole: JsonValue;
  if (fromInput) {
    whole = lookup.input;
  } else {
    const found = lookup.result(source);
    const name = lookup.name(source);
    if (found.status === 'not-run') {
      return { ok: false, error: `Reference "${shown}" has no value because node "${name}" has not run.` };
    }
    if (found.status === 'no-result') {
      return { ok: false, error: `Reference "${shown}" has no value because node "${name}" produces no result.` };
    }
    whole = found.value;
  }
  if (property === undefined) return { ok: true, value: whole };

  const owner = fromInput ? 'trigger input' : `result of node "${lookup.name(source)}"`;
  const found = readProperty(whole, property);
  if (found.ok) return found;
  if (found.reason === 'not-object') {
    return {
      ok: false,
      error: `Cannot read property "${property}" in reference "${shown}" because the ${owner} is not an object.`,
    };
  }
  return {
    ok: false,
    error: `Reference "${shown}" points to a missing property "${property}" in the ${owner}.`,
    missing: true,
  };
}

function resolveTemplate(template: string, lookup: ValueLookup): Resolved<string> {
  let text = '';
  for (const part of parseTemplate(template)) {
    if (part.kind === 'text') {
      text += part.text;
      continue;
    }
    const resolved = resolveRef(part.ref, lookup);
    if (!resolved.ok) return resolved;
    text += toText(resolved.value);
  }
  return { ok: true, value: text };
}

export function resolveBinding(binding: NodeBinding, lookup: ValueLookup): Resolved {
  if (isLiteral(binding)) return { ok: true, value: binding.value };
  if (isTemplate(binding)) return resolveTemplate(binding.template, lookup);
  return resolveRef(binding, lookup);
}

export function resolveInputs(
  inputs: Record<string, NodeBinding> | undefined,
  lookup: ValueLookup,
): Resolved<Record<string, JsonValue>> {
  const entries: [string, JsonValue][] = [];
  for (const [key, binding] of Object.entries(inputs ?? {})) {
    const resolved = resolveBinding(binding, lookup);
    if (!resolved.ok) {
      return { ok: false, error: `Input "${key}": ${resolved.error}` };
    }
    entries.push([key, resolved.value]);
  }
  return { ok: true, value: Object.fromEntries(entries) };
}

export function resolvePrompt(prompt: AgentNode['prompt'], lookup: ValueLookup): Resolved<string> {
  if (!isTemplate(prompt)) return { ok: true, value: prompt };
  const resolved = resolveTemplate(prompt.template, lookup);
  if (resolved.ok) return resolved;
  return { ok: false, error: `Could not resolve a value in the prompt. ${resolved.error}` };
}
