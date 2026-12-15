import { layers, type Link as FlowEdge, type Point, type Size } from '../diagram';
export type { Link as FlowEdge } from '../diagram';

export interface FlowNode {
  id: string;
  label: string;
}

export interface FlowStep {
  at: string;
  note: string;
}

export const COLUMN_GAP = 200;
export const ROW_GAP = 80;

// Even if a unique identifier is specified by the agent, it does not merge different connections.
const escapeId = (id: string) => id.replaceAll('%', '%25').replaceAll('>', '%3E');
export const edgeKey = ({ from, to }: FlowEdge) => `${escapeId(from)}->${escapeId(to)}`;

export function layoutFlow(nodes: readonly FlowNode[], edges: readonly FlowEdge[]) {
  const ids = new Set<string>(),
    seen = new Set<string>();
  const known = nodes.filter(({ id }) => !ids.has(id) && ids.add(id));
  const links = edges.filter((edge) => {
    const key = edgeKey(edge);
    return ids.has(edge.from) && ids.has(edge.to) && !seen.has(key) && seen.add(key);
  });
  // Includes loops placed from entry points, as well as loops with no entry points.
  const targets = new Set(links.map((e) => e.to));
  const roots = [...[...ids].filter((id) => !targets.has(id)), ...ids];
  const { back, depth } = layers(roots, links);
  const placed = new Map<string, Point>();
  for (const [column, group] of Map.groupBy(ids, (id) => depth.get(id)!)) {
    group.forEach((id, i) => placed.set(id, { x: column * COLUMN_GAP, y: (i - (group.length - 1) / 2) * ROW_GAP }));
  }
  return { known, links, ids, placed, back };
}
export const FOLLOW_ZOOM = 0.9;
export const FOLLOW_PADDING = 24;
export const NODE_BOX = { width: 180, height: 40 };

/**
 * The nodes to capture when scrolling the view. If the current node and its directly adjacent nodes (previous and
 * next) are within the `zoom` scale and inside the `view`, they are all captured. otherwise, only the current
 * node is captured. If the current node does not exist, returns an empty list to prevent view movement.
 */
export function focusNodes(
  at: string | null,
  edges: readonly FlowEdge[],
  placed: ReadonlyMap<string, Point>,
  view: Size,
  zoom: number,
): string[] {
  if (at === null || !placed.has(at)) return [];
  const near = new Set([at]);
  for (const { from, to } of edges) {
    if (from === at && placed.has(to)) near.add(to);
    if (to === at && placed.has(from)) near.add(from);
  }
  const points = [...near].map((id) => placed.get(id)!);
  const width = Math.max(...points.map((p) => p.x)) - Math.min(...points.map((p) => p.x)) + NODE_BOX.width;
  const height = Math.max(...points.map((p) => p.y)) - Math.min(...points.map((p) => p.y)) + NODE_BOX.height;
  const fits = width * zoom + FOLLOW_PADDING * 2 <= view.width && height * zoom + FOLLOW_PADDING * 2 <= view.height;
  return fits ? [...near] : [at];
}

export function stepAt(
  steps: readonly FlowStep[],
  index: number,
  ids: ReadonlySet<string>,
): { at: string | null; note: string } {
  const step = steps[Math.min(Math.max(index, 0), steps.length - 1)];
  if (!step) return { at: null, note: '' };
  return { at: ids.has(step.at) ? step.at : null, note: step.note };
}

export interface StepState {
  index: number;
  playing: boolean;
}

export type StepMove = 'prev' | 'next' | 'toggle' | 'tick';

export function moveStep(state: StepState, move: StepMove, total: number): StepState {
  const last = Math.max(total - 1, 0);
  switch (move) {
    case 'next':
      return { index: Math.min(state.index + 1, last), playing: false };
    case 'prev':
      return { index: Math.max(state.index - 1, 0), playing: false };
    case 'toggle':
      if (state.playing) return { ...state, playing: false };
      // Clicking this at the final step takes you back to the beginning.
      return { index: state.index >= last ? 0 : state.index, playing: last > 0 };
    case 'tick': {
      if (!state.playing) return state;
      const index = Math.min(state.index + 1, last);
      return { index, playing: index < last };
    }
  }
}
