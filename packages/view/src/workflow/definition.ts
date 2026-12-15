import type {
  AgentNode,
  BuiltinRef,
  ConditionOp,
  TriggerOn,
  WorkflowSummary,
  NodeDefinition,
  WorkflowDefinition,
} from '@yes-chef/core/api';

export const INPUT_REF = 'input';
export const BUILTIN_REFS: readonly BuiltinRef[] = [
  '$now',
  '$today',
  '$task.workspace',
  '$workflow.shared',
  '$task.title',
  '$task.id',
  '$task.createdAt',
  '$workflow.name',
  '$node.name',
  '$trigger.on',
];
export const TRIGGER_KINDS: readonly TriggerOn[] = ['manual', 'cron', 'cli'];

export const CONDITION_OPS: readonly ConditionOp[] = [
  'eq',
  'ne',
  'contains',
  'not-contains',
  'starts-with',
  'ends-with',
  'gt',
  'gte',
  'lt',
  'lte',
  'empty',
  'not-empty',
];

export const EMPTY_OPS: readonly ConditionOp[] = ['empty', 'not-empty'];

/**
 * The ID pointing to the start node in a graph. Begins with characters not allowed in node IDs (`@`) to avoid overlap
 * with any node ID. Also used for graph selection (`selected`, `onSelect`) and highlighting (`marks`).
 */
export const START_BLOCK_ID = '@entry';

export const START_EDGE_ID = '@start';

export const triggerNodeId = (id: string) => '@trigger:' + id;

/** Even when validation fails due to ID duplication, you can individually select and modify each card. */
export function triggerNodes({ triggers }: WorkflowDefinition) {
  const seen = new Set<string>();
  return triggers.map((trigger, index) => {
    const key = seen.has(trigger.id) ? trigger.id + ':' + index : trigger.id;
    seen.add(trigger.id);
    return { key, id: triggerNodeId(key), trigger, index };
  });
}

/** Blank names in existing files are displayed as IDs in both the list and search functionality. */
export function workflowTitle({ name, id }: WorkflowSummary) {
  return name.trim() || id;
}
export function workflowNames(items: readonly WorkflowSummary[]) {
  return new Map(items.map((item) => [item.id, workflowTitle(item)]));
}
export function sortWorkflows(items: readonly WorkflowSummary[]) {
  return items.toSorted((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
}

export function nodeName(node: NodeDefinition): string {
  return node.name.trim() || node.id;
}

export function nodeById(definition: WorkflowDefinition, id: string): NodeDefinition | undefined {
  return definition.nodes.find((node) => node.id === id);
}

type Link = { from: string; to: string };
export function adjacency(edges: readonly Link[], direction: 'in' | 'out' | 'both' = 'out') {
  const links = new Map<string, string[]>();
  function add(key: string, value: string) {
    const next = links.get(key);
    if (next) next.push(value);
    else links.set(key, [value]);
  }
  for (const { from, to } of edges) {
    if (direction !== 'in') add(from, to);
    if (direction !== 'out') add(to, from);
  }
  return links;
}

// If a path has traveled one or more edges, it only includes the starting point when returning to it via a cycle.
// If stopAt is specified, it walks to the first node matching the condition in each path.
export function distances(next: ReadonlyMap<string, string[]>, from: string, stopAt?: (id: string) => boolean) {
  const found = new Map<string, number>();
  const queue = [from];
  for (const id of queue) {
    const step = (found.get(id) ?? 0) + 1;
    for (const to of next.get(id) ?? []) {
      if (found.has(to)) continue;
      found.set(to, step);
      if (to !== from && !stopAt?.(to)) queue.push(to);
    }
  }
  return found;
}

export function ancestors(definition: WorkflowDefinition, nodeId: string) {
  return new Set(distances(adjacency(definition.edges, 'in'), nodeId).keys());
}

export function canReach(definition: WorkflowDefinition, from: string, to: string): boolean {
  return distances(adjacency(definition.edges), from).has(to);
}

// If a path reaches the destination without passing through the session source, it cannot be reused.
export function sessionProblem(definition: WorkflowDefinition, node: AgentNode, source: AgentNode) {
  if (!node.agent || !node.model) return 'select';
  if (node.agent !== source.agent) return 'agent';
  if (node.model !== source.model) return 'model';
  const { start, edges } = definition;
  const before = distances(adjacency(edges, 'in'), node.id, (id) => id === source.id);
  if (
    source.id === node.id ||
    node.id === start ||
    !before.has(source.id) ||
    (source.id !== start && (before.has(start) || !canReach(definition, start, source.id)))
  )
    return 'path';
  return undefined;
}
