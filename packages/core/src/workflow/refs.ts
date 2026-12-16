import { diagnostic, type Diagnostic } from '../errors.js';
import { templateRefs } from './template.js';
import { ID_PATTERN } from '../identifiers.js';
import {
  BUILTIN_REFS,
  INPUT_REF,
  type BuiltinRef,
  type NodeBinding,
  type NodeDefinition,
  type TemplateBinding,
} from './types.js';
import type { JsonValue } from '../json.js';

export function isBuiltinRef(ref: string): ref is BuiltinRef {
  return BUILTIN_REFS.some((name) => name === ref);
}

interface Ref {
  source: string;
  property?: string;
}

export function parseRef(ref: string): Ref | null {
  const dot = ref.indexOf('.');
  const source = dot === -1 ? ref : ref.slice(0, dot);
  if (!ID_PATTERN.test(source)) return null;
  if (dot === -1) return { source };
  const property = ref.slice(dot + 1);
  if (property === '') return null;
  return { source, property };
}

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

export function formatRef(ref: Ref): string {
  return ref.property === undefined ? ref.source : `${ref.source}.${ref.property}`;
}

export function describeRef(ref: Ref, nameOf: (nodeId: string) => string): string {
  const source = ref.source === INPUT_REF ? INPUT_REF : nameOf(ref.source);
  return formatRef({ ...ref, source });
}

export function isLiteral(binding: NodeBinding): binding is { value: JsonValue } {
  return typeof binding === 'object' && 'value' in binding;
}

export function isTemplate(binding: NodeBinding): binding is TemplateBinding {
  return typeof binding === 'object' && 'template' in binding;
}

interface RefSite {
  path: string[];
  ref: string;
  written: string;
}

function templateSites(path: string[], template: string): RefSite[] {
  return templateRefs(template).map(({ ref, written }) => ({ path, ref, written }));
}

export function refsOf(node: NodeDefinition): RefSite[] {
  switch (node.type) {
    case 'user-input':
      return [
        ...(isTemplate(node.question) ? templateSites(['question'], node.question.template) : []),
        ...(node.initial && isTemplate(node.initial) ? templateSites(['initial'], node.initial.template) : []),
      ];
    case 'end':
      return node.memo && isTemplate(node.memo) ? templateSites(['memo'], node.memo.template) : [];
    case 'switch':
    case 'condition':
      return [{ path: ['left'], ref: node.left, written: node.left }];
    case 'plugin':
      return Object.entries(node.inputs ?? {}).flatMap(([name, binding]): RefSite[] => {
        const path = ['inputs', name];
        if (isLiteral(binding)) return [];
        if (isTemplate(binding)) return templateSites(path, binding.template);
        return [{ path, ref: binding, written: binding }];
      });
    case 'agent':
      return isTemplate(node.prompt) ? templateSites(['prompt'], node.prompt.template) : [];
  }
}

export function inputBindingError(field: string, cause: Diagnostic): Diagnostic {
  return diagnostic('INPUT_BINDING', `Input "${field}": ${cause.message}`, { field, cause });
}
