import { own, propertyNames, isObjectSchema, schemaProperties, inputTitle, requiredNames } from '../json';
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
}

export type SectionKind = 'session' | 'pause' | 'profile' | 'inputs' | 'output' | 'trigger';

export interface CardSection {
  kind: SectionKind;
  icon?: Api.TriggerOn;
  label: string;
  rows: CardRow[];
  more: number;
}

interface CardBody {
  text: string;
  parts?: workflow.PromptPart[];
  title: string;
  lines: 1 | 3;
  empty?: boolean;
}

export interface NodeCard {
  subtitle: string;
  body?: CardBody;
  sections: CardSection[];
  branches?: number;
}

export const MAX_ROWS = 5;

const BLANK = '—';

function section(t: Translate, kind: SectionKind, rows: CardRow[]): CardSection {
  return {
    kind,
    label: t(`graph.card.${kind}`),
    rows: rows.slice(0, MAX_ROWS),
    more: Math.max(0, rows.length - MAX_ROWS),
  };
}

export function hasDivider(section: CardSection, index: number) {
  return index > 0 && (section.kind === 'inputs' || section.kind === 'output');
}

function pauseSection(node: Api.AgentNode | Api.PluginNode, t: Translate) {
  return node.pauseAfter ? [section(t, 'pause', [{ value: t('graph.card.pauseAfter') }])] : [];
}

function schemaRows(schema: Api.JsonSchema, t: Translate): CardRow[] {
  const properties = isObjectSchema(schema) ? schemaProperties(schema) : [];
  if (properties.length === 0) return [{ value: workflow.schemaTypeLabel(schema, t) }];
  return properties.map(([name, property]) => {
    const description = typeof property.description === 'string' ? property.description.trim() : '';
    return { name, code: true, value: description || workflow.schemaTypeLabel(property, t), quiet: true };
  });
}

const PROMPT_LINES = 3;

function promptBody(definition: Api.WorkflowDefinition, node: Api.AgentNode, t: Translate): CardBody {
  const prompt = workflow.promptParts(definition, node.prompt, t);
  const title = workflow.partsText(prompt).trim();
  if (!title) {
    const text = t('graph.card.noPrompt');
    return { text, title: text, lines: PROMPT_LINES, empty: true };
  }
  const parts: workflow.PromptPart[] = [];
  let left = PROMPT_LINES;
  for (const [index, part] of prompt.entries()) {
    if (part.kind === 'chip') {
      parts.push(part);
      continue;
    }
    let text = index === 0 ? part.text.trimStart() : part.text;
    if (index === prompt.length - 1) text = text.trimEnd();
    const lines = text.split('\n', left + 1);
    const shown = lines.slice(0, left).join('\n');
    if (shown) parts.push({ kind: 'text', text: shown });
    left -= lines.length - 1;
    if (left <= 0) break;
  }
  const chips = parts.some((part) => part.kind === 'chip');
  return { text: workflow.partsText(parts), title, lines: PROMPT_LINES, ...(chips && { parts }) };
}

function sessionText(definition: Api.WorkflowDefinition, { session }: Api.AgentNode, t: Translate) {
  if (session?.mode !== 'continue') return t('graph.card.session.new');
  const from = workflow.nodeById(definition, session.from);
  const source = from ? workflow.nodeName(from) : session.from || t('agent.session.select');
  return [t('graph.card.session.continue'), source, session.compact && t('agent.compact')].filter(Boolean).join(' · ');
}

function agentCard(definition: Api.WorkflowDefinition, node: Api.AgentNode, t: Translate): NodeCard {
  return {
    subtitle: [t('nodeType.agent'), node.agent, node.model || t('agent.model.select')].filter(Boolean).join(' · '),
    body: promptBody(definition, node, t),
    sections: [
      section(t, 'session', [{ value: sessionText(definition, node, t) }]),
      ...pauseSection(node, t),
      section(t, 'output', node.output ? schemaRows(node.output, t) : [{ value: t('form.markdown') }]),
    ],
  };
}

function conditionCard(definition: Api.WorkflowDefinition, node: Api.ConditionNode, t: Translate): NodeCard {
  // `empty` and `not-empty` take no comparison value.
  const expression = [
    workflow.refText(definition, node.left, t),
    t(`graph.op.${node.op}`),
    ...(node.right === undefined ? [] : [JSON.stringify(node.right)]),
  ].join(' ');
  return {
    subtitle: t('nodeType.condition'),
    body: { text: expression, title: expression, lines: 1 },
    // Condition nodes do not return a result
    sections: [section(t, 'output', [{ value: t('graph.card.none'), quiet: true }])],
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
  for (const name of new Set([...names, ...Object.keys(inputs)])) {
    const title = inputTitle(schema, name);
    const value = own(inputs, name);
    if (value !== undefined) rows.push({ name: title, value: workflow.bindingText(definition, value, t) });
    else if (required.includes(name)) rows.push({ name: title, value: BLANK, quiet: true });
  }
  const sections: CardSection[] = [];
  if (node.profile !== undefined) {
    const value = catalog.profileName(node.profile);
    sections.push(section(t, 'profile', [{ value }]));
  }
  sections.push(...pauseSection(node, t));
  if (rows.length) sections.push(section(t, 'inputs', rows));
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
  } else if (from) source = t('values' in from ? 'trigger.values' : 'nodeType.agent');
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
        : t('trigger.inputFrom.pick');
    value = t('start.listTarget', { target });
  } else {
    value = t(
      trigger.on === 'cli'
        ? 'trigger.stdin'
        : trigger.on === 'cron'
          ? 'trigger.inputFrom.fixed'
          : 'trigger.inputFrom.field',
    );
  }
  return {
    subtitle: info || t(`trigger.mode.${trigger.on}`),
    sections: [{ ...section(t, 'trigger', [{ value }]), icon: trigger.on }],
  };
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
    case 'switch': {
      const text = workflow.refText(definition, node.left, t);
      return { subtitle: kind, body: { text, title: text, lines: 1 }, sections: [], branches: node.cases.length + 1 };
    }
    case 'user-input':
    case 'end': {
      const text = workflow.promptText(definition, node.type === 'user-input' ? node.question : (node.memo ?? ''), t);
      const subtitle =
        node.type === 'end' ? t(`outcome.${node.outcome}`) : t(node.options ? 'input.choice' : 'input.text');
      return {
        subtitle: kind + ' · ' + subtitle,
        body: text ? { text, title: text, lines: 3 } : undefined,
        sections: [],
      };
    }
    case 'condition':
      return conditionCard(definition, node, t);
    case 'plugin':
      return pluginCard(definition, node, t, kind, catalog);
  }
}

const CARD = { padding: 12, head: 34, gap: 10, bodyFrame: 14, line: 18, rowGap: 2, divider: 13 } as const;

/**
 * Approximate number of characters per line. Used only to estimate the height of prompts that overflow to new
 * lines
 */
const CHARS_PER_LINE = 30;

function bodyLines(body: CardBody): number {
  if (body.lines === 1 || body.empty) return 1;
  const wrapped = body.text
    .split('\n')
    .reduce((sum, line) => sum + Math.max(1, Math.ceil(line.length / CHARS_PER_LINE)), 0);
  return Math.min(3, wrapped);
}

/**
 * Estimated card height before drawing. Used to find a suitable position below existing nodes when placing a new
 * node, ensuring no overlap. The actual height is recorded after drawing
 */
export function cardHeight(card: NodeCard): number {
  let height = CARD.padding * 2 + CARD.head;
  if (card.body) {
    height += CARD.gap + CARD.bodyFrame + CARD.line * bodyLines(card.body);
  }
  card.sections.forEach((item, index) => {
    const lines = item.rows.length + (item.more > 0 ? 1 : 0);
    height += index === 0 ? CARD.gap : hasDivider(item, index) ? CARD.divider : CARD.rowGap;
    height += lines * CARD.line + Math.max(0, lines - 1) * CARD.rowGap;
  });
  return Math.max(NODE_HEIGHT, height + (card.branches ?? 0) * 28);
}
