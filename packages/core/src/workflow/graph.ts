import type { EdgeDefinition, NodeDefinition, WorkflowDefinition } from './types.js';

export function nodeById(definition: WorkflowDefinition, id: string) {
  return definition.nodes.find((node) => node.id === id);
}

// Creates an index only when validation or progress calculation is needed. Handles missing or cyclic file
// references during editing.
export class WorkflowGraph {
  readonly nodes = new Map<string, NodeDefinition>();
  private readonly forward: Map<string, EdgeDefinition[]>;
  private readonly reverse: Map<string, EdgeDefinition[]>;
  readonly reachable: Set<string>;

  constructor(readonly definition: WorkflowDefinition) {
    for (const node of definition.nodes) if (!this.nodes.has(node.id)) this.nodes.set(node.id, node);
    this.forward = Map.groupBy(definition.edges, (edge) => edge.from);
    this.reverse = Map.groupBy(definition.edges, (edge) => edge.to);
    this.reachable = this.walk(definition.start).add(definition.start);
  }

  label = (id: string) => {
    const name = this.nodes.get(id)?.name;
    return name?.trim() ? name : id;
  };

  outgoing(id: string) {
    return this.forward.get(id) ?? [];
  }

  next(id: string, when?: EdgeDefinition['when']) {
    const node = this.nodes.get(id);
    if (!node) return null;
    const edges = this.outgoing(id);
    const edge = node.type === 'condition' || node.type === 'switch' ? edges.find((e) => e.when === when) : edges[0];
    return edge?.to ?? null;
  }

  private walk(start: string, reverse = false, stopAt?: string) {
    const seen = new Set<string>();
    const edges = reverse ? this.reverse : this.forward;
    const pending = [start];
    while (pending.length) {
      for (const edge of edges.get(pending.pop()!) ?? []) {
        const target = reverse ? edge.from : edge.to;
        if (seen.has(target)) continue;
        seen.add(target);
        if (target !== stopAt) pending.push(target);
      }
    }
    return seen;
  }

  // Stops reverse traversal from the referenced node. Still, if it reaches the starting point, there exists a path
  // without reference traversal.
  precedence(from: string, to: string) {
    const paths = this.walk(to, true, from);
    if (!paths.has(from)) return 'never';
    const { start } = this.definition;
    if (from === to || to === start || !this.reachable.has(to)) return 'sometimes';
    return from === start || !paths.has(start) ? 'always' : 'sometimes';
  }

  hasCycle() {
    // Checks for cycles that do not reach the starting point.
    const incoming = new Map(Array.from(this.reverse, ([id, edges]) => [id, edges.length]));
    const free = Array.from(this.forward.keys()).filter((id) => !incoming.has(id));
    while (free.length) {
      for (const { to } of this.outgoing(free.pop()!)) {
        const left = incoming.get(to)! - 1;
        if (left) incoming.set(to, left);
        else {
          incoming.delete(to);
          free.push(to);
        }
      }
    }
    return incoming.size > 0;
  }

  remaining(id: string, ended: boolean) {
    if (!this.nodes.has(id)) return ended ? 0 : 1;
    const lengths = new Map<string, number>();
    const longest = (ids: string[]) => Math.max(0, ...ids.map((key) => lengths.get(key) ?? 0));
    const after = (key: string) => {
      const node = this.nodes.get(key);
      if (node?.type === 'switch')
        return this.outgoing(key)
          .map(({ to }) => to)
          .filter((child) => this.nodes.has(child));
      const next = node?.type === 'condition' ? [this.next(key, true), this.next(key, false)] : [this.next(key)];
      return next.filter((child): child is string => child !== null && this.nodes.has(child));
    };
    const roots = ended ? after(id) : [id];
    const stack = roots.toReversed();
    // Computes subsequent nodes first. Connections that return to the currently being processed node (0) are not
    // counted.
    while (stack.length) {
      const key = stack.at(-1)!;
      if (!lengths.has(key)) {
        lengths.set(key, 0);
        stack.push(
          ...after(key)
            .reverse()
            .filter((child) => !lengths.has(child)),
        );
      } else {
        if (lengths.get(key) === 0) lengths.set(key, 1 + longest(after(key)));
        stack.pop();
      }
    }
    return longest(roots);
  }
}
