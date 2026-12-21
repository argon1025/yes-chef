import type { EdgeDefinition, NodeDefinition, WorkflowDefinition } from '@yes-chef/core/api';
import { INPUT_REF, nodeById, WorkflowGraph } from '@yes-chef/workflow';
import { START_EDGE_ID, START_BLOCK_ID, nodeName } from './definition';

export type NodeChoice =
  { type: Exclude<NodeDefinition['type'], 'plugin'> } | { type: 'plugin'; use: string; title: string };

type ConnectProblem = 'unknown-node' | 'cycle' | 'output-used' | 'branch-used' | 'branch-missing';

export type EditResult = { definition: WorkflowDefinition } | { problem: ConnectProblem };

export interface Output {
  from: string;
  when?: EdgeDefinition['when'];
}

export function edgeIds(definition: WorkflowDefinition): string[] {
  const seen = new Map<string, number>();
  return definition.edges.map(({ from, to, when }) => {
    const base = `${from}>${to}${when === undefined ? '' : `:${when}`}`;
    const count = (seen.get(base) ?? 0) + 1;
    seen.set(base, count);
    return count === 1 ? base : `${base}#${count}`;
  });
}

function fromOutput(edge: EdgeDefinition, { from, when }: Output, branching: boolean): boolean {
  return !edge.repeat && edge.from === from && (!branching || edge.when === when);
}

export function connectionTargets(graph: WorkflowGraph, from: string) {
  return Array.from(graph.connections(from).keys(), (id) => {
    const node = graph.nodes.get(id)!;
    return { id, node, label: nodeName(node) };
  });
}

export function setLoop(
  definition: WorkflowDefinition,
  from: string,
  start?: string,
  session: NonNullable<EdgeDefinition['repeat']>['session'] = 'new',
): WorkflowDefinition {
  const edges = definition.edges.filter((edge) => edge.from !== from || !edge.repeat);
  if (start) {
    const graph = new WorkflowGraph({ ...definition, edges });
    if (!graph.repeatTargets(from).includes(start)) return definition;
    edges.push({ from, to: start, repeat: { session } });
  }
  return { ...definition, edges };
}

export function connectNodes(definition: WorkflowDefinition, { from, to, when }: Output & { to: string }): EditResult {
  if (from === START_BLOCK_ID) {
    if (!nodeById(definition, to)) return { problem: 'unknown-node' };
    return { definition: definition.start === to ? definition : { ...definition, start: to } };
  }
  const source = nodeById(definition, from);
  if (!source || !nodeById(definition, to)) return { problem: 'unknown-node' };
  if (source.type === 'end') return { problem: 'output-used' };
  const branching = source.type === 'switch';
  if (source.type === 'switch' && when !== 'default' && !source.cases.some((entry) => entry.id === when))
    return { problem: 'branch-missing' };
  const output = { from, when: branching ? when : undefined };
  if (definition.edges.some((edge) => fromOutput(edge, output, branching))) {
    return { problem: branching ? 'branch-used' : 'output-used' };
  }
  const mode = new WorkflowGraph(definition).connections(from).get(to);
  if (!mode) return { problem: 'cycle' };
  const edge: EdgeDefinition = { from, to, ...(branching && { when }) };
  return { definition: { ...definition, edges: [...definition.edges, edge] } };
}

export function addAfter(definition: WorkflowDefinition, node: NodeDefinition, output: Output): EditResult {
  if (nodeById(definition, node.id)) return { problem: 'unknown-node' };
  const source = nodeById(definition, output.from);
  let added = node;
  if (node.type === 'switch' && source?.type === 'compose' && node.left === INPUT_REF)
    added = { ...node, left: source.id };
  if (node.type === 'end' && source?.type === 'compose' && !node.result) added = { ...node, result: source.id };
  const result = connectNodes({ ...definition, nodes: [...definition.nodes, added] }, { ...output, to: node.id });
  if (node.type === 'review' && source && 'definition' in result)
    return { definition: setLoop(result.definition, node.id, source.id) };
  return result;
}

export function setNext(
  definition: WorkflowDefinition,
  { from, when, to }: Output & { to: string | null },
): EditResult {
  const source = nodeById(definition, from);
  if (!source) return { problem: 'unknown-node' };
  const branching = source.type === 'switch';
  if (to && definition.edges.some((e) => fromOutput(e, { from, when }, branching) && e.to === to))
    return { definition };
  const cleared = {
    ...definition,
    edges: definition.edges.filter((edge) => !fromOutput(edge, { from, when }, branching)),
  };
  return to === null ? { definition: cleared } : connectNodes(cleared, { from, to, when });
}

export function removeElements(
  definition: WorkflowDefinition,
  { nodes = [], edges = [] }: { nodes?: string[]; edges?: string[] },
): WorkflowDefinition {
  const removed = new Set(nodes);
  const ids = edgeIds(definition);
  const removedEdges = new Set(edges);
  const keptNodes = definition.nodes.filter((node) => !removed.has(node.id));
  const keptEdges = definition.edges.filter(
    (edge, index) => !removedEdges.has(ids[index]!) && !removed.has(edge.from) && !removed.has(edge.to),
  );
  const start = removed.has(definition.start) || removedEdges.has(START_EDGE_ID) ? '' : definition.start;
  if (
    keptNodes.length === definition.nodes.length &&
    keptEdges.length === definition.edges.length &&
    start === definition.start
  ) {
    return definition;
  }
  return { ...definition, start, nodes: keptNodes, edges: keptEdges };
}
