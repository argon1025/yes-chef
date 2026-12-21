import { LoopIndex } from './loops.ts';
import type { AgentSettings, AgentNode, EdgeDefinition, NodeDefinition, WorkflowDefinition } from './definition.ts';

export function nodeById(definition: WorkflowDefinition, id: string) {
  return definition.nodes.find((node) => node.id === id);
}

export function sessionMismatch(node: AgentSettings, source: Partial<AgentSettings>): 'agent' | 'model' | undefined {
  if (node.agent !== source.agent) return 'agent';
  if (node.model !== source.model) return 'model';
}

type Link = { from: string; to: string; repeat?: unknown };
export function adjacency(edges: readonly Link[], direction: 'in' | 'out' | 'both' = 'out') {
  const links = new Map<string, string[]>();
  function add(key: string, value: string) {
    const next = links.get(key);
    if (next) next.push(value);
    else links.set(key, [value]);
  }
  for (const { from, to, repeat } of edges) {
    if (repeat) continue;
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

// Creates an index only when validation or progress calculation is needed. Handles missing or cyclic file
// references during editing.
export class WorkflowGraph {
  readonly nodes = new Map<string, NodeDefinition>();
  private readonly forward: Map<string, EdgeDefinition[]>;
  private readonly reverse: Map<string, string[]>;
  readonly reachable: Set<string>;

  readonly loops: LoopIndex;
  readonly definition: WorkflowDefinition;
  private readonly longest = new Map<string, number>();
  constructor(definition: WorkflowDefinition) {
    this.definition = definition;
    for (const node of definition.nodes) if (!this.nodes.has(node.id)) this.nodes.set(node.id, node);
    this.forward = Map.groupBy(definition.edges, (edge) => edge.from);
    this.reverse = adjacency(definition.edges, 'in');
    this.reachable = new Set([definition.start]);
    for (const id of this.reachable) {
      for (const edge of this.outgoing(id)) if (!edge.repeat) this.reachable.add(edge.to);
    }

    // Kahn's algorithm from the leaves. The insertion order supports a reverse walk from any node.
    const pending = new Map<string, number>();
    const leaves: string[] = [];
    for (const id of this.nodes.keys()) {
      const count = this.outgoing(id).filter((e) => !e.repeat && this.nodes.has(e.to)).length;
      if (count) pending.set(id, count);
      else leaves.push(id);
    }
    for (const id of leaves) {
      const edges = this.outgoing(id);
      const type = this.nodes.get(id)?.type;
      const next = type === 'switch' ? edges : edges.filter((edge) => !edge.repeat).slice(0, 1);
      const longest = next.reduce((max, e) => (e.repeat ? max : Math.max(max, this.longest.get(e.to) ?? 0)), 0);
      this.longest.set(id, 1 + longest);
      for (const parent of this.reverse.get(id) ?? []) {
        const count = pending.get(parent);
        if (count === 1) leaves.push(parent);
        if (count) pending.set(parent, count - 1);
      }
    }
    this.loops = new LoopIndex(this, definition.edges);
  }

  label = (id: string) => {
    const name = this.nodes.get(id)?.name;
    return name?.trim() ? name : id;
  };

  outgoing(id: string) {
    return this.forward.get(id) ?? [];
  }

  route(id: string, when?: string) {
    const node = this.nodes.get(id);
    if (!node) return;
    const edges = this.outgoing(id);
    return edges.find((edge) => !edge.repeat && (node.type !== 'switch' || edge.when === when));
  }

  /** The sole remaining predecessor in a reverse topological walk lies on every path from the start. */
  requiredBefore(to: string) {
    const required = new Set<string>();
    if (!this.reachable.has(to)) return required;
    const pending = new Set([to]);
    for (const id of this.longest.keys()) {
      if (!pending.delete(id)) continue;
      if (!pending.size && id !== to) required.add(id);
      if (id === this.definition.start) break;
      for (const parent of this.reverse.get(id) ?? []) if (this.reachable.has(parent)) pending.add(parent);
    }
    return required;
  }

  connections(from: string) {
    const before = distances(this.reverse, from);
    return new Map(
      Array.from(this.nodes.keys())
        .filter((id) => id !== from && !before.has(id))
        .map((id) => [id, 'forward'] as const),
    );
  }

  repeatTargets(from: string) {
    return [...this.requiredBefore(from)].filter((id) => this.loops.available(this, from, id));
  }

  sessionProblem(node: AgentNode, source: AgentNode, required?: Set<string>) {
    if (!node.agent || !node.model) return 'select';
    const mismatch = sessionMismatch(node, source);
    if (mismatch) return mismatch;
    if (!(required?.has(source.id) ?? this.precedence(source.id, node.id) === 'always')) return 'path';
  }

  // Stops reverse traversal from the referenced node. Still, if it reaches the starting point, there exists a path
  // without reference traversal.
  precedence(from: string, to: string) {
    const paths = distances(this.reverse, to, (id) => id === from);
    if (!paths.has(from)) return 'never';
    const { start } = this.definition;
    if (from === to || to === start || !this.reachable.has(to)) return 'sometimes';
    return from === start || !paths.has(start) ? 'always' : 'sometimes';
  }

  hasCycle() {
    return this.longest.size !== this.nodes.size;
  }

  remaining(id: string, ended: boolean) {
    if (!this.nodes.has(id)) return ended ? 0 : 1;
    // Invalid drafts can contain an unmarked cycle. Bound their estimate by the number of distinct steps.
    const count = this.longest.get(id) ?? distances(adjacency(this.definition.edges), id).set(id, 0).size;
    return count - Number(ended);
  }
}
