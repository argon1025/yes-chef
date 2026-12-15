import type { EdgeDefinition, NodeDefinition, WorkflowDefinition } from '@yes-chef/core/api';
import { canReach, nodeById, START_EDGE_ID, START_BLOCK_ID } from './definition';

export type NodeChoice = { type: 'agent' } | { type: 'condition' } | { type: 'plugin'; use: string; title: string };

type ConnectProblem = 'unknown-node' | 'cycle' | 'output-used' | 'branch-used' | 'branch-missing';

export type EditResult = { definition: WorkflowDefinition } | { problem: ConnectProblem };

export interface Output {
  from: string;
  when?: boolean;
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

function fromOutput(edge: EdgeDefinition, { from, when }: Output, isCondition: boolean): boolean {
  return edge.from === from && (!isCondition || edge.when === when);
}

export function connectNodes(definition: WorkflowDefinition, { from, to, when }: Output & { to: string }): EditResult {
  if (from === START_BLOCK_ID) {
    if (!nodeById(definition, to)) return { problem: 'unknown-node' };
    return { definition: definition.start === to ? definition : { ...definition, start: to } };
  }
  const source = nodeById(definition, from);
  if (!source || !nodeById(definition, to)) return { problem: 'unknown-node' };
  const isCondition = source.type === 'condition';
  if (isCondition && when === undefined) return { problem: 'branch-missing' };
  const output = { from, when: isCondition ? when : undefined };
  if (definition.edges.some((edge) => fromOutput(edge, output, isCondition))) {
    return { problem: isCondition ? 'branch-used' : 'output-used' };
  }
  if (from === to || canReach(definition, to, from)) return { problem: 'cycle' };
  const edge: EdgeDefinition = output.when === undefined ? { from, to } : { from, to, when: output.when };
  return { definition: { ...definition, edges: [...definition.edges, edge] } };
}

export function addAfter(definition: WorkflowDefinition, node: NodeDefinition, output: Output): EditResult {
  if (nodeById(definition, node.id)) return { problem: 'unknown-node' };
  return connectNodes({ ...definition, nodes: [...definition.nodes, node] }, { ...output, to: node.id });
}

export function setNext(
  definition: WorkflowDefinition,
  { from, when, to }: Output & { to: string | null },
): EditResult {
  const source = nodeById(definition, from);
  if (!source) return { problem: 'unknown-node' };
  const isCondition = source.type === 'condition';
  const cleared = {
    ...definition,
    edges: definition.edges.filter((edge) => !fromOutput(edge, { from, when }, isCondition)),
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
