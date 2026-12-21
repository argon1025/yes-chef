import { own } from '../json';
import { MarkerType, type Edge, type Node } from '@xyflow/react';
import type { NodeDefinition, WorkflowDefinition } from '@yes-chef/core/api';
import type { Translate } from '../i18n';
import type { Tone } from '../ui';
import { indexPlugins, type PluginIndex } from '../plugins/model';
import { nodeCard, startCard, triggerCard, type NodeCard } from './card';
import { triggerNodes, triggerLabel, triggerCaption, nodeById, nodeName, START_BLOCK_ID } from '../workflow';
import { diagramEdges } from './route';
import type { Point, Size } from './layout';
import type { SessionGroup } from './session-groups';

export type Mark = 'error' | 'warning';

export type OutputSlot = 'next' | `case:${string}`;

export function outputSlots(node?: NodeDefinition): OutputSlot[] {
  if (node?.type === 'end') return [];
  if (node?.type === 'switch') return [...node.cases.map((entry) => `case:${entry.id}` as const), 'case:default'];
  return ['next'];
}
export function branchOf(slot?: string | null) {
  return slot?.startsWith('case:') ? slot.slice(5) : undefined;
}
import { branchLabel } from '../workflow';
type CardData = { source?: string; plugins?: PluginIndex; mark?: Mark; card: NodeCard; free: OutputSlot[] };
type NodeData = CardData & { node: NodeDefinition; kind: string; session?: { tone: Tone; label: string } };
type EntryData = CardData & { node?: never; session?: never; title: string };
type WorkflowFlowNode = Node<NodeData, 'workflow'>;
type EntryFlowNode = Node<EntryData, 'trigger' | 'start'>;
export type FlowNode = WorkflowFlowNode | EntryFlowNode;
export type FlowEdge = Edge<{ label: string | null; lane: number | null; repeat?: boolean }, 'workflow'>;

type PluginTitle = (use: string) => string | undefined;

export function nodeKind(node: NodeDefinition, t: Translate, pluginTitle?: PluginTitle): string {
  if (node.type === 'plugin') return pluginTitle?.(node.use) ?? node.use;
  return t(`nodeType.${node.type}`);
}

export function freeOutputs(
  definition: WorkflowDefinition,
  node: NodeDefinition,
  out = definition.edges.filter((edge) => edge.from === node.id),
): OutputSlot[] {
  return outputSlots(node).filter(
    (slot) => !out.some((edge) => !edge.repeat && (slot === 'next' || edge.when === branchOf(slot))),
  );
}

const NO_CATALOG = indexPlugins();

function ariaLabel(name: string, mark: Mark | undefined, t: Translate, session?: string): string {
  return [name, mark && t(`graph.mark.${mark}`), session].filter(Boolean).join(', ');
}

function sharedSession(
  definition: WorkflowDefinition,
  node: NodeDefinition,
  group: SessionGroup,
  t: Translate,
): string {
  const names = group.members
    .filter((id) => id !== node.id)
    .map((id) => {
      const other = nodeById(definition, id);
      return other ? nodeName(other) : id;
    });
  return t('graph.card.session.shared', { names: names.join(', ') });
}

interface NodeOptions {
  positions: Record<string, Point>;
  sizes: Record<string, Size>;
  selected: string | null;
  marks?: Record<string, Mark>;
  editable: boolean;
  t: Translate;
  catalog?: PluginIndex;
  describedBy?: string;
  sessions?: ReadonlyMap<string, SessionGroup>;
}

function nodeProps(id: string, { positions, sizes, selected, editable }: NodeOptions) {
  const measured = own(sizes, id);
  return {
    id,
    position: own(positions, id) ?? { x: 0, y: 0 },
    ...(measured && { measured }),
    selected: selected === id,
    draggable: editable,
    connectable: editable,
  };
}

export function toTriggerNodes(definition: WorkflowDefinition, options: NodeOptions): EntryFlowNode[] {
  const { marks, t, catalog = NO_CATALOG } = options;
  return triggerNodes(definition).map(({ id, trigger }) => {
    const mark = own(marks, id);
    return {
      ...nodeProps(id, options),
      type: 'trigger',
      connectable: false,
      data: {
        title: triggerLabel(trigger, t, definition.triggers),
        mark,
        card: triggerCard(trigger, { t, catalog }),
        ...(trigger.from && 'use' in trigger.from && { source: trigger.from.use, plugins: catalog }),
        free: [],
      },
      ariaLabel: ariaLabel(triggerCaption(trigger, t, definition.triggers), mark, t),
      deletable: options.editable,
    };
  });
}

export function toStartNode(definition: WorkflowDefinition, options: NodeOptions): EntryFlowNode {
  const { marks, editable, t, describedBy } = options;
  const mark = own(marks, START_BLOCK_ID);
  return {
    ...nodeProps(START_BLOCK_ID, options),
    type: 'start',
    data: {
      ...(mark ? { mark } : {}),
      title: t('start.title'),
      card: startCard(definition, t),
      free: editable && !nodeById(definition, definition.start) ? ['next'] : [],
    },
    deletable: false,
    ariaLabel: ariaLabel(t('graph.start.label', { count: definition.triggers.length }), mark, t),
    ...(describedBy ? { domAttributes: { 'aria-describedby': describedBy } } : {}),
  };
}

export function toFlowNodes(definition: WorkflowDefinition, options: NodeOptions): WorkflowFlowNode[] {
  const { marks, editable, t, catalog = NO_CATALOG, sessions } = options;
  const outgoing = Map.groupBy(definition.edges, (edge) => edge.from);
  return definition.nodes.map((node) => {
    const mark = own(marks, node.id);
    const kind = nodeKind(node, t, catalog.pluginTitle);
    const group = sessions?.get(node.id);
    const session = group && { tone: group.tone, label: sharedSession(definition, node, group, t) };
    return {
      ...nodeProps(node.id, options),
      type: 'workflow',
      data: {
        node,
        plugins: node.type === 'plugin' ? catalog : undefined,
        ...(mark ? { mark } : {}),
        kind,
        card: nodeCard(definition, node, { t, kind, catalog }),
        free: editable ? freeOutputs(definition, node, outgoing.get(node.id) ?? []) : [],
        ...(session ? { session } : {}),
      },
      deletable: editable,
      ariaLabel: ariaLabel(t('graph.nodeLabel', { type: kind, name: nodeName(node) }), mark, t, session?.label),
    };
  });
}

export function toFlowEdges(
  definition: WorkflowDefinition,
  options: { selectedEdges: string[]; editable: boolean; t: Translate; lanes?: Record<string, number> },
): FlowEdge[] {
  const { selectedEdges, editable, t, lanes = {} } = options;
  const selected = new Set(selectedEdges);
  const { start, links } = diagramEdges(definition);
  const edges = [...start, ...links].map(({ id, from, to, source, target, when, repeat }): FlowEdge => {
    const names = { from: source ? nodeName(source) : t('start.title'), to: nodeName(target) };
    const branch = branchLabel(source, when, t);
    const label = repeat ? t('repeat.label') : branch;
    return {
      id,
      type: 'workflow',
      source: from,
      target: to,
      sourceHandle: when === undefined ? null : 'case:' + when,
      markerEnd: { type: MarkerType.ArrowClosed, width: 16, height: 16 },
      selected: selected.has(id),
      selectable: editable,
      focusable: editable,
      deletable: editable,
      reconnectable: editable && !repeat ? 'target' : false,
      data: { label, lane: lanes[id] ?? null, ...(repeat && { repeat: true }) },
      ariaLabel: label === null ? t('graph.edgeLabel', names) : t('graph.edgeBranchLabel', { ...names, branch: label }),
    };
  });
  for (const { id, trigger } of triggerNodes(definition)) {
    edges.push({
      id: id + '>entry',
      source: id,
      target: START_BLOCK_ID,
      type: 'workflow',
      selectable: false,
      deletable: false,
      reconnectable: false,
      focusable: false,
      markerEnd: { type: MarkerType.ArrowClosed, width: 16, height: 16 },
      data: { label: null, lane: lanes[id + '>entry'] ?? null },
      ariaLabel: t('graph.edgeLabel', { from: triggerLabel(trigger, t, definition.triggers), to: t('start.title') }),
    });
  }
  return edges;
}
