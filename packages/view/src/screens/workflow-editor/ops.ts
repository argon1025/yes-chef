import { DEFAULT_WORKFLOW_ICON } from '@yes-chef/workflow';
import type { Translate } from '../../i18n';
import type * as Api from '@yes-chef/core/api';
import { INPUT_REF, type NodeChoice } from '../../workflow';

export function newDefinition(random: () => number = Math.random): Api.WorkflowDefinition {
  return {
    version: 1,
    ui: { icon: { ...DEFAULT_WORKFLOW_ICON } },
    name: '',
    triggers: [{ id: newTriggerId([], random), on: 'manual' }],
    start: '',
    nodes: [],
    edges: [],
  };
}

export function nextId(taken: Iterable<string>, prefix: string): string {
  const used = new Set(taken);
  for (let number = 1; ; number += 1) {
    const id = `${prefix}${number}`;
    if (!used.has(id)) return id;
  }
}

const NODE_ID_PREFIX: Record<Api.NodeType, string> = {
  agent: 'agent',
  compose: 'compose',
  review: 'review',
  switch: 'switch',
  end: 'end',
  plugin: 'plugin',
};
const ID_CHARS = 'abcdefghijklmnopqrstuvwxyz0123456789';

// If the deleted ID is reused, it may mix with previous run results, so a random 8-character ID is prioritized.
function randomId(taken: Iterable<string>, name: string, random: () => number): string {
  const used = new Set(taken);
  const prefix = `${name}_`;
  for (let tries = 0; tries < 100; tries += 1) {
    let suffix = '';
    for (let index = 0; index < 8; index += 1) {
      const pick = Math.floor(random() * ID_CHARS.length);
      suffix += ID_CHARS[Math.min(Math.max(pick, 0), ID_CHARS.length - 1)];
    }
    if (!used.has(prefix + suffix)) return prefix + suffix;
  }
  return nextId(used, prefix);
}

export function newNodeId(taken: Iterable<string>, type: Api.NodeType, random: () => number = Math.random): string {
  return randomId(taken, NODE_ID_PREFIX[type], random);
}

export function newTriggerId(taken: Iterable<string>, random: () => number = Math.random): string {
  return randomId(taken, 'trigger', random);
}

/** Removes items with undefined values. In the definition, "default" means the item is absent. */
export function omitUndefined<T extends object>(value: T): T {
  return Object.fromEntries(Object.entries(value).filter(([, item]) => item !== undefined)) as T;
}

const ids = (nodes: readonly Api.NodeDefinition[]) => nodes.map((n) => n.id);

// The add-node menu and the graph share this, so both assign names and IDs the same way. The agent and model start
// empty because the user must choose them.
export function newNode(choice: NodeChoice, base: Api.WorkflowDefinition, t: Translate): Api.NodeDefinition {
  const { type } = choice;
  const id = newNodeId(ids(base.nodes), type);
  if (type === 'plugin') return { id, type, name: choice.title, use: choice.use };
  const number = base.nodes.filter((node) => node.type === type).length + 1;
  const name = t('screen.editor.newNodeName', { type: t(`nodeType.${type}`), number });
  if (type === 'compose' || type === 'review')
    return { id, type, name, question: t(type === 'review' ? 'review.default' : 'compose.default') };
  if (type === 'end') return { id, type, name, outcome: 'done' };
  if (type === 'switch') return { id, type, name, left: INPUT_REF, cases: [{ id: 'case1', value: '' }] };
  return { id, type, name, agent: '', model: '', prompt: '' };
}

export function duplicateNode(node: Api.NodeDefinition, base: Api.WorkflowDefinition, t: Translate) {
  const copy = {
    ...node,
    id: newNodeId(ids(base.nodes), node.type),
    name: t('screen.editor.copyName', { name: node.name }),
  };
  delete copy.ui;
  return copy;
}

export function replaceNode(definition: Api.WorkflowDefinition, node: Api.NodeDefinition): Api.WorkflowDefinition {
  const nodes = definition.nodes.map((item) => (item.id === node.id ? node : item));
  if (node.type !== 'switch') return { ...definition, nodes };
  const edges = definition.edges.filter(
    (edge) => edge.from !== node.id || edge.when === 'default' || node.cases.some((entry) => entry.id === edge.when),
  );
  return { ...definition, nodes, edges: edges.length === definition.edges.length ? definition.edges : edges };
}

const DEFAULT_CRON = '0 9 * * 1-5';

export function newTrigger(on: Api.TriggerOn, id: string): Api.TriggerDefinition {
  if (on === 'list') return { id, on, from: newSource('values') };
  return on === 'cron' ? { id, on, cron: DEFAULT_CRON } : { id, on };
}

export function setTriggerOn(trigger: Api.TriggerDefinition, on: Api.TriggerOn): Api.TriggerDefinition {
  const { id, name, ui, from, each, input, inputs } = trigger;
  if (on === 'cli' || on === 'manual') return omitUndefined({ id, name, ui, on });
  const cron = on === 'cron' ? (trigger.cron ?? DEFAULT_CRON) : undefined;
  if (from !== undefined) {
    return omitUndefined({ id, name, ui, on, cron, from, each: on === 'cron' ? each : undefined, input, inputs });
  }
  if (on === 'list') return omitUndefined({ id, name, ui, on, from: newSource('values') });
  const fixed = typeof input === 'object' ? input : undefined;
  return omitUndefined({ id, name, ui, on, cron, input: fixed });
}

export function setTriggerListed(trigger: Api.TriggerDefinition, listed: boolean): Api.TriggerDefinition {
  if (trigger.on !== 'cron') return trigger;
  const { id, name, ui, on, cron } = trigger;
  return omitUndefined({ id, name, ui, on, cron, from: listed ? newSource('values') : undefined });
}

export type SourceKind = 'values' | 'use' | 'agent';

export function sourceKind(from: Api.ItemSource): SourceKind {
  if ('values' in from) return 'values';
  return 'use' in from ? 'use' : 'agent';
}

export function newSource(kind: SourceKind, id = ''): Api.ItemSource {
  switch (kind) {
    case 'values':
      return { values: [] };
    case 'use':
      return { use: id };
    case 'agent':
      return { agent: { agent: '', model: '', prompt: '' } };
  }
}

// Allows editing one item at a time, even when duplicate IDs exist, using the current screen order.
export function editTrigger(definition: Api.WorkflowDefinition, index: number, next?: Api.TriggerDefinition) {
  const rows = definition.triggers;
  const triggers = next ? rows.with(index, omitUndefined(next)) : rows.toSpliced(index, 1);
  return { ...definition, triggers };
}
