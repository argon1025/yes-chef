import type { WorkflowDefinition } from '@yes-chef/core/api';
import { adjacency, distances, WorkflowGraph } from '@yes-chef/workflow';
import type { Tone } from '../ui';

export const SESSION_TONES: readonly Tone[] = ['teal', 'pink', 'lime', 'orange', 'indigo'];

export interface SessionGroup {
  tone: Tone;
  group: number;
  members: readonly string[];
}

// Groups agent nodes that share a session. Skips links that do not meet the conditions for reuse, which can happen
// while editing.
export function sessionGroups(definition: WorkflowDefinition): ReadonlyMap<string, SessionGroup> {
  const { nodes } = definition;
  const graph = new WorkflowGraph(definition);
  const ids = [...graph.nodes.keys()];
  const links = adjacency(
    nodes.flatMap((node) => {
      if (node.type !== 'agent' || node.session?.mode !== 'continue') return [];
      const source = graph.nodes.get(node.session.from);
      if (source?.type !== 'agent' || graph.sessionProblem(node, source)) return [];
      return [{ from: source.id, to: node.id }];
    }),
    'both',
  );
  const groups = new Map<string, SessionGroup>();
  let count = 0;
  for (const first of ids) {
    if (!links.has(first) || groups.has(first)) continue;
    const connected = distances(links, first);
    const members = ids.filter((id) => connected.has(id));
    const group = { tone: SESSION_TONES[count % SESSION_TONES.length]!, group: count++, members };
    for (const id of members) groups.set(id, group);
  }
  return groups;
}
