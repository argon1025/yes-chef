import { isRecord } from '../json';
import type { AgentNode, JsonSchema, NodeDefinition, TriggerDefinition, WorkflowDefinition } from '@yes-chef/core/api';
import type { Translate } from '../i18n';
import { BUILTIN_REFS, INPUT_REF, nodeById, nodeName } from './definition';
import { parseTemplate } from './template';

type RefParts =
  | { source: 'input'; id: string; property?: string }
  | { source: 'node'; id: string; node: NodeDefinition; property?: string }
  | { source: 'unknown'; id: string; property?: string };

export function refParts(definition: WorkflowDefinition, ref: string): RefParts {
  const dot = ref.indexOf('.');
  const id = dot === -1 ? ref : ref.slice(0, dot);
  const property = dot === -1 ? {} : { property: ref.slice(dot + 1) };
  if (id === INPUT_REF) return { source: 'input', id, ...property };
  const node = nodeById(definition, id);
  return node ? { source: 'node', id, node, ...property } : { source: 'unknown', id, ...property };
}

export function refText(definition: WorkflowDefinition, ref: string, t: Translate): string {
  const builtin = BUILTIN_REFS.find((name) => name === ref);
  if (builtin) return t(`builtin.${builtin}`);
  if (ref.startsWith('$')) return ref;
  const parts = refParts(definition, ref);
  if (parts.source === 'input') {
    const scope =
      parts.property ??
      t(definition.taskMode === 'batch' ? 'graph.type.array' : definition.input ? 'graph.ref.whole' : 'form.text');
    return t('graph.ref.input') + ' · ' + scope;
  }
  if (parts.source === 'unknown') return parts.id + ' · ' + (parts.property ?? t('graph.ref.whole'));
  const { node } = parts;
  const base = nodeName(node);
  const same = definition.nodes.filter((item) => nodeName(item) === base);
  const name = same.length > 1 ? base + ' (' + (same.indexOf(node) + 1) + ')' : base;
  const plain = node.type === 'agent' && !node.output;
  const scope = parts.property ?? t(plain ? 'graph.ref.body' : 'graph.ref.whole');
  return t('graph.ref.node', { name }) + ' · ' + scope;
}

export function isTemplateBinding(binding: unknown): binding is { template: string } {
  return isRecord(binding) && typeof binding.template === 'string';
}

function isFixedBinding(binding: unknown): binding is { value: unknown } {
  return isRecord(binding) && 'value' in binding;
}

const oneLine = (text: string) => text.replace(/\s+/g, ' ').trim();

export function bindingText(definition: WorkflowDefinition, binding: unknown, t: Translate): string {
  if (typeof binding === 'string') return refText(definition, binding, t);
  if (isTemplateBinding(binding)) {
    return oneLine(promptText(definition, binding, t));
  }
  if (isFixedBinding(binding)) {
    return typeof binding.value === 'string'
      ? `"${oneLine(binding.value)}"`
      : (JSON.stringify(binding.value) ?? 'null');
  }
  return JSON.stringify(binding) ?? '';
}

export type PromptPart = { kind: 'text'; text: string } | { kind: 'chip'; label: string };

export function promptParts(definition: WorkflowDefinition, prompt: AgentNode['prompt'], t: Translate): PromptPart[] {
  if (typeof prompt === 'string') {
    return prompt === '' ? [] : [{ kind: 'text', text: prompt }];
  }
  if (!isTemplateBinding(prompt)) return [];
  return parseTemplate(prompt.template).map((part) =>
    part.kind === 'text'
      ? { kind: 'text', text: part.text }
      : // Empty placeholders (`{{}}`) have no target, so they are left unchanged.
        part.ref === ''
        ? { kind: 'text', text: part.written }
        : { kind: 'chip', label: refText(definition, part.ref, t) },
  );
}

export function promptText(definition: WorkflowDefinition, prompt: AgentNode['prompt'], t: Translate): string {
  return partsText(promptParts(definition, prompt, t));
}

export const partsText = (parts: readonly PromptPart[]) =>
  parts.map((p) => (p.kind === 'text' ? p.text : `[${p.label}]`)).join('');

export function triggerLabel(
  trigger: Pick<TriggerDefinition, 'name' | 'on'>,
  t: Translate,
  all: readonly Pick<TriggerDefinition, 'name' | 'on'>[] = [],
): string {
  const name = trigger.name?.trim();
  if (name) return name;
  const base = t(`triggerOn.${trigger.on}`);
  const same = all.filter((each) => !each.name?.trim() && each.on === trigger.on);
  const order = same.indexOf(trigger);
  return same.length > 1 && order >= 0 ? `${base} ${order + 1}` : base;
}

/** Unnamed direct triggers have 'trigger' already included in the start pattern. */
export function triggerCaption(trigger: TriggerDefinition, t: Translate, all: readonly TriggerDefinition[]) {
  const name = triggerLabel(trigger, t, all);
  return trigger.on === 'manual' && !trigger.name?.trim() ? name : t('validation.trigger', { name });
}

export function schemaTypeLabel(schema: JsonSchema, t: Translate): string {
  if (Array.isArray(schema.enum) || 'const' in schema) return t('graph.type.enum');
  const type = Array.isArray(schema.type) ? schema.type.find((item) => item !== 'null') : schema.type;
  switch (type) {
    case 'string':
      return t('graph.type.string');
    case 'number':
      return t('form.number');
    case 'integer':
      return t('graph.type.integer');
    case 'boolean':
      return t('graph.type.boolean');
    case 'array':
      return t('graph.type.array');
    case 'object':
      return t('graph.type.object');
  }
  if (isRecord(schema.properties)) return t('graph.type.object');
  if ('items' in schema) return t('graph.type.array');
  return t('graph.type.any');
}
