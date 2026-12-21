import type { EdgeDefinition, NodeDefinition } from './definition.ts';

export interface Loop {
  edge: EdgeDefinition & { repeat: NonNullable<EdgeDefinition['repeat']> };
  members: Set<string>;
}

interface Network {
  nodes: ReadonlyMap<string, NodeDefinition>;
  outgoing(from: string): readonly EdgeDefinition[];
  requiredBefore(to: string): Set<string>;
}

/** One entry, one exit. Every forward path in the interval must arrive at its review. */
export function segment(graph: Network, start: string, end: string): Set<string> | undefined {
  if (graph.nodes.get(end)?.type !== 'review' || !graph.requiredBefore(end).has(start)) return;
  const members = new Set([start]);
  for (const id of members) {
    if (id === end) continue;
    const forward = graph.outgoing(id).filter((e) => !e.repeat);
    if (!forward.length) return;
    for (const edge of forward) members.add(edge.to);
  }
  return members.has(end) ? members : undefined;
}

export class LoopIndex {
  private readonly byNode = new Map<string, Loop>();
  readonly invalid = new Set<string>();

  constructor(graph: Network, edges: readonly EdgeDefinition[]) {
    for (const node of graph.nodes.values()) {
      if (node.type === 'review' && graph.outgoing(node.id).filter((e) => e.repeat).length !== 1)
        this.invalid.add(node.id);
    }
    for (const edge of edges) {
      if (!edge.repeat) continue;
      const members = segment(graph, edge.to, edge.from);
      if (!members || edge.when !== undefined || !graph.outgoing(edge.from).some((e) => !e.repeat)) {
        this.invalid.add(edge.from);
        continue;
      }
      const loop: Loop = { edge: { ...edge, repeat: edge.repeat }, members };
      for (const id of members) {
        const other = this.byNode.get(id);
        if (other) {
          this.invalid.add(other.edge.from);
          this.invalid.add(edge.from);
        } else this.byNode.set(id, loop);
      }
    }
  }
  at(id: string) {
    return this.byNode.get(id);
  }
  available(graph: Network, from: string, to: string) {
    const members = segment(graph, to, from);
    if (!members) return false;
    for (const id of members) {
      const loop = this.at(id);
      if (loop && loop.edge.from !== from) return false;
    }
    return true;
  }
}
