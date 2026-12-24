import {
  own,
  propertyNames,
  propertySchema,
  isObjectSchema,
  schemaProperties,
  inputTitle,
  isMultiline,
  requiredNames,
} from '../json';
import type * as Api from '@yes-chef/core/api';
import type { Translate } from '../i18n';
import type { PluginIndex } from '../plugins/model';
import * as workflow from '../workflow';
import { NODE_HEIGHT } from './layout';

interface CardRow {
  name?: string;
  code?: boolean;
  value: string;
  quiet?: boolean;
  warning?: boolean;
  tone?: 'green' | 'red';
  parts?: workflow.PromptPart[];
}

export type SectionKind =
  | 'session'
  | 'profile'
  | 'inputs'
  | 'output'
  | 'trigger'
  | 'permission'
  | 'text'
  | 'prompt'
  | 'question'
  | 'reason'
  | 'result'
  | 'initial'
  | 'choices'
  | 'target'
  | 'params'
  | 'mapping'
  | 'values';

export interface CardSection {
  kind: SectionKind;
  icon?: Api.TriggerOn;
  label: string;
  rows: CardRow[];
}

export interface NodeCard {
  subtitle: string;
  sections: CardSection[];
  branches?: number;
}

export const MAX_ROWS = 5;

const BLANK = '—';

function section(t: Translate, kind: Exclude<SectionKind, 'text'>, rows: CardRow[]): CardSection {
  return { kind, label: t(`graph.card.${kind}`), rows };
}

export function isText(kind: SectionKind) {
  return (
    kind === 'text' ||
    kind === 'values' ||
    kind === 'prompt' ||
    kind === 'question' ||
    kind === 'reason' ||
    kind === 'initial'
  );
}

function schemaRows(schema: Api.JsonSchema, t: Translate): CardRow[] {
  const properties = isObjectSchema(schema) ? schemaProperties(schema) : [];
  if (properties.length === 0) return [{ value: workflow.schemaTypeLabel(schema, t) }];
  return properties.map(([name, property]) => {
    const description = typeof property.description === 'string' ? property.description.trim() : '';
    return { name, code: true, value: description || workflow.schemaTypeLabel(property, t), quiet: true };
  });
}

function reference(part: workflow.ReferencePart): CardRow {
  return { value: workflow.partsText([part]), parts: [part] };
}

function bindingRow(definition: Api.WorkflowDefinition, binding: Api.NodeBinding, t: Translate): CardRow {
  if (typeof binding === 'string') return reference(workflow.referencePart(definition, binding, t));
  if (workflow.isTemplateBinding(binding)) {
    const parts = workflow.promptParts(definition, binding, t);
    return { value: workflow.partsText(parts), parts };
  }
  if (typeof binding.value === 'string') return { value: '"' + binding.value + '"' };
  return { value: workflow.bindingText(definition, binding, t) };
}

function textSection(t: Translate, kind: 'prompt' | 'question' | 'reason' | 'initial', parts: workflow.PromptPart[]) {
  const value = workflow.partsText(parts).trim();
  if (!value)
    return section(t, kind, [{ value: t(kind === 'prompt' ? 'graph.card.noPrompt' : 'graph.card.none'), quiet: true }]);
  return section(t, kind, [{ value, ...(parts.some((p) => p.kind === 'chip') && { parts }) }]);
}

function sessionText(definition: Api.WorkflowDefinition, { session }: Api.AgentNode, t: Translate) {
  if (session?.mode !== 'continue') return t('graph.card.session.new');
  const from = workflow.nodeById(definition, session.from);
  const source = from ? workflow.nodeName(from) : session.from || t('agent.session.select');
  return [t('graph.card.session.continue'), source, session.compact && t('agent.compact')].filter(Boolean).join(' · ');
}

function agentCard(definition: Api.WorkflowDefinition, node: Api.AgentNode, t: Translate): NodeCard {
  return {
    subtitle: [t('nodeType.agent'), node.agent, node.model || t('agent.model.select'), node.effort]
      .filter(Boolean)
      .join(' · '),
    sections: [
      ...(node.permission ? [section(t, 'permission', [{ value: node.permission }])] : []),
      section(t, 'session', [{ value: sessionText(definition, node, t) }]),
      textSection(t, 'prompt', workflow.promptParts(definition, node.prompt, t)),
      section(t, 'output', node.output ? schemaRows(node.output, t) : [{ value: t('form.markdown') }]),
    ],
  };
}

function pluginCard(
  definition: Api.WorkflowDefinition,
  node: Api.PluginNode,
  t: Translate,
  kind: string,
  catalog: PluginIndex,
): NodeCard {
  const found = catalog.node(node.use);
  const inputs = node.inputs ?? {};
  const schema = found?.node.input;
  const names = propertyNames(schema);
  const required = requiredNames(schema);
  const rows: CardRow[] = [];
  const texts: CardSection[] = [];
  for (const name of new Set([...names, ...Object.keys(inputs)])) {
    const title = inputTitle(schema, name);
    const value = own(inputs, name);
    if (value === undefined && !required.includes(name)) continue;
    const field = propertySchema(schema, name);
    const multiline = isMultiline(field);
    let row: CardRow;
    if (value === undefined) row = { value: BLANK, quiet: true };
    else if (field?.format === 'password') row = { value: '••••••' };
    else if (multiline && typeof value === 'object' && 'value' in value && typeof value.value === 'string')
      row = { value: value.value };
    else row = bindingRow(definition, value, t);
    if (multiline) texts.push({ kind: 'text', label: title, rows: [row] });
    else rows.push({ name: title, ...row });
  }
  const sections: CardSection[] = [];
  if (node.profile !== undefined) {
    const value = catalog.profileName(node.profile);
    sections.push(section(t, 'profile', [{ value }]));
  }
  if (rows.length) sections.push(section(t, 'inputs', rows));
  sections.push(...texts);
  const output = found?.node.output;
  const none = { value: found ? t('graph.card.none') : BLANK, quiet: true };
  sections.push(section(t, 'output', output ? schemaRows(output, t) : [none]));
  const subtitle = found && node.name.trim() !== kind ? `${found.plugin.name} · ${kind}` : (found?.plugin.name ?? kind);
  return { subtitle, sections };
}

function triggerInfo(trigger: Api.TriggerDefinition, t: Translate, catalog: PluginIndex): string {
  const { from } = trigger;
  let source;
  if (from && 'use' in from) {
    const found = catalog.source(from.use);
    source = found ? `${found.plugin.name} · ${found.source.title}` : from.use;
  } else if (from && 'agent' in from) {
    const { model, effort } = from.agent;
    source = effort ? [t('nodeType.agent'), model, effort].filter(Boolean).join(' · ') : t('nodeType.agent');
  } else if (from) source = t('trigger.values');
  return [trigger.on === 'cron' && trigger.cron?.trim(), source].filter(Boolean).join(' · ');
}

export function triggerCard(
  trigger: Api.TriggerDefinition,
  { t, catalog }: { t: Translate; catalog: PluginIndex },
): NodeCard {
  const info = triggerInfo(trigger, t, catalog);
  let value: string;
  if (trigger.from) {
    const target =
      trigger.on === 'cron'
        ? t(trigger.each === 'all' ? 'trigger.each.all' : 'trigger.each.new')
        : t('triggerType.list');
    value = t('start.listTarget', { target });
  } else {
    value = t(
      trigger.on === 'cli' ? 'trigger.stdin' : trigger.on === 'cron' ? 'trigger.inputFrom.fixed' : 'triggerType.manual',
    );
  }
  const sections: CardSection[] = [{ ...section(t, 'trigger', [{ value }]), icon: trigger.on }];
  const { from } = trigger;
  const texts: CardSection[] = [];
  if (from && 'use' in from) {
    const schema = catalog.source(from.use)?.source.params;
    if (from.profile) sections.push(section(t, 'profile', [{ value: catalog.profileName(from.profile) }]));
    const params: CardRow[] = [];
    for (const [name, item] of Object.entries(from.params ?? {})) {
      const label = inputTitle(schema, name);
      const field = propertySchema(schema, name);
      if (isMultiline(field) && typeof item === 'string') texts.push({ kind: 'text', label, rows: [{ value: item }] });
      else params.push({ name: label, value: field?.format === 'password' ? '••••••' : JSON.stringify(item) });
    }
    if (params.length) sections.push(section(t, 'params', params));
  } else if (from && 'agent' in from) {
    if (from.agent.permission) sections.push(section(t, 'permission', [{ value: from.agent.permission }]));
    texts.push(textSection(t, 'prompt', [{ kind: 'text', text: from.agent.prompt }]));
  } else if (from && 'values' in from && from.values.length) {
    const value = from.values.map((item) => (typeof item === 'string' ? item : JSON.stringify(item))).join('\n');
    texts.push(section(t, 'values', [{ value }]));
  }
  const mappedValue = (binding: Api.Binding): CardRow => {
    if (typeof binding !== 'string') return { value: JSON.stringify(binding.value) };
    return reference({ kind: 'chip', origin: 'trigger', label: binding });
  };
  const mapping: CardRow[] = Object.entries(trigger.inputs ?? {}).map(([name, binding]) => ({
    name,
    code: true,
    ...mappedValue(binding),
  }));
  if (!from && trigger.on === 'cron' && typeof trigger.input === 'object' && typeof trigger.input.value === 'string') {
    texts.push({ kind: 'text', label: t('graph.card.fixedInput'), rows: [{ value: trigger.input.value }] });
  } else if (trigger.input !== undefined) {
    mapping.push({ name: t('graph.ref.whole'), ...mappedValue(trigger.input) });
  }
  if (mapping.length) sections.push(section(t, 'mapping', mapping));
  sections.push(...texts);
  return { subtitle: info || t(`trigger.mode.${trigger.on}`), sections };
}

export function startCard(definition: Api.WorkflowDefinition, t: Translate): NodeCard {
  const batch = definition.taskMode === 'batch';
  const itemType = definition.input ? workflow.schemaTypeLabel(definition.input, t) : t('form.text');
  const rows = definition.input ? schemaRows(definition.input, t) : [{ value: t('form.text') }];
  return {
    subtitle: t(batch ? 'start.batchHint' : 'start.eachHint'),
    sections: [
      ...(definition.triggers.length ? [] : [section(t, 'trigger', [{ value: t('graph.start.none'), warning: true }])]),
      section(t, 'output', batch ? [{ value: t('start.arrayOf', { type: itemType }) }] : rows),
    ],
  };
}

export function nodeCard(
  definition: Api.WorkflowDefinition,
  node: Api.NodeDefinition,
  { t, kind, catalog }: { t: Translate; kind: string; catalog: PluginIndex },
): NodeCard {
  switch (node.type) {
    case 'agent':
      return agentCard(definition, node, t);
    case 'switch':
      return {
        subtitle: kind,
        sections: [section(t, 'target', [reference(workflow.referencePart(definition, node.left, t))])],
        branches: node.cases.length + 1,
      };
    case 'review': {
      const repeat = definition.edges.find((e) => e.from === node.id && e.repeat);
      const start = definition.nodes.find((n) => n.id === repeat?.to);
      return {
        subtitle: kind,
        sections: [
          textSection(t, 'question', workflow.promptParts(definition, node.question, t)),
          section(t, 'session', [
            { name: t('review.loopStart'), value: start ? workflow.nodeName(start) : t('review.start') },
            ...(repeat?.repeat
              ? [{ name: t('review.session'), value: t(`review.session.${repeat.repeat.session}`) }]
              : []),
          ]),
        ],
      };
    }
    case 'compose':
      return {
        subtitle: kind,
        sections: [
          textSection(t, 'question', workflow.promptParts(definition, node.question, t)),
          section(t, 'output', node.output ? schemaRows(node.output, t) : [{ value: t('graph.type.string') }]),
        ],
      };
    case 'end':
      return {
        subtitle: kind,
        sections: [
          section(t, 'result', [
            { value: t(`outcome.${node.outcome}`), tone: node.outcome === 'failed' ? 'red' : 'green' },
          ]),
          ...(node.result
            ? [section(t, 'output', [reference(workflow.referencePart(definition, node.result, t))])]
            : []),
          textSection(t, 'reason', workflow.promptParts(definition, node.memo ?? '', t)),
        ],
      };
    case 'plugin':
      return pluginCard(definition, node, t, kind, catalog);
  }
}

// Only used before React Flow measures a new node. Keep in sync with the collapsed card in graph.css.
export function cardHeight(card: NodeCard): number {
  let height = 24 + 34;
  if (card.branches) height += 48 + card.branches * 28;
  for (const item of card.branches ? card.sections.slice(1) : card.sections) {
    if (isText(item.kind)) {
      const lines = item.rows[0]!.value.split('\n').reduce(
        (n, line) => n + Math.max(1, Math.ceil(line.length / 30)),
        0,
      );
      height += 10 + 18 + 5 + 14 + Math.min(4, lines) * 20;
    } else if (item.rows.some((row) => row.name !== undefined) || item.rows.length > 1) {
      const count = item.kind === 'output' ? item.rows.length : Math.min(item.rows.length, MAX_ROWS);
      height += 10 + 18 + count * 22 + (item.rows.length > count ? 22 : 0);
    } else {
      height += 10 + 18;
    }
  }
  return Math.max(NODE_HEIGHT, height);
}
