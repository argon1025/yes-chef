import { roundedPath, type Box as Rect } from '../diagram';
/**
 * Keep React Flow's smooth step path unless it crosses a node. Route affected edges through a horizontal
 * lane below the obstructing nodes, using their measured bounds including content below each node.
 */
import type { NodeDefinition, WorkflowDefinition, EdgeDefinition } from '@yes-chef/core/api';
import { triggerNodes, START_EDGE_ID, START_BLOCK_ID, edgeIds } from '../workflow';
import { caseIndex, switchHandleY, HANDLE_Y, NODE_WIDTH, nodeRects, ROW_GAP, type Point, type Size } from './layout';

export const EDGE_EXIT = 20;
/**
 * Place the lane halfway across the gap below the obstructing node.
 */
export const LANE_GAP = ROW_GAP / 2;
export const LANE_SPACING = 20;
const CLEARANCE = 8;
const CORNER = 10;

interface Segment {
  from: Point;
  to: Point;
}

// A connection to draw. The one from the start block has no source node. Connections to missing nodes are not drawn,
// but they stay in the definition while editing.
interface Link {
  id: string;
  from: string;
  to: string;
  when?: string;
  repeat?: EdgeDefinition['repeat'];
  source?: NodeDefinition;
  target: NodeDefinition;
}
export function diagramEdges(definition: WorkflowDefinition) {
  const nodes = new Map(definition.nodes.map((n) => [n.id, n]));
  const ids = edgeIds(definition);
  const links: Link[] = [];
  for (const [index, { from, to, when, repeat }] of definition.edges.entries()) {
    const source = nodes.get(from),
      target = nodes.get(to);
    if (source && target)
      links.push({
        id: ids[index]!,
        from,
        to,
        source,
        target,
        repeat,
        when: source.type === 'switch' ? when : undefined,
      });
  }
  const target = nodes.get(definition.start);
  const start: Link[] = target ? [{ id: START_EDGE_ID, from: START_BLOCK_ID, to: target.id, target }] : [];
  return { start, links };
}

function crosses({ from, to }: Segment, rect: Rect): boolean {
  return (
    Math.max(from.x, to.x) > rect.x &&
    Math.min(from.x, to.x) < rect.x + rect.width &&
    Math.max(from.y, to.y) > rect.y &&
    Math.min(from.y, to.y) < rect.y + rect.height
  );
}

function straightRoute(source: Point, target: Point): Segment[] {
  const points: Point[] =
    target.x >= source.x
      ? [source, { x: (source.x + target.x) / 2, y: source.y }, { x: (source.x + target.x) / 2, y: target.y }, target]
      : [
          source,
          { x: source.x + EDGE_EXIT, y: source.y },
          { x: source.x + EDGE_EXIT, y: (source.y + target.y) / 2 },
          { x: target.x - EDGE_EXIT, y: (source.y + target.y) / 2 },
          { x: target.x - EDGE_EXIT, y: target.y },
          target,
        ];
  return points.slice(1).map((to, index) => ({ from: points[index]!, to }));
}

const bottomOf = (rect: Rect) => rect.y + rect.height;

/**
 * Map each rerouted edge ID to its lane's y-coordinate in flow space. Omit edges that keep their default path.
 * Apply the same rules to the start block (`START_BLOCK_ID`) and its outgoing edge (`START_EDGE_ID`).
 * - Exclude the endpoints and start `LANE_GAP` below the lowest obstacle on the default path.
 * - Move down past any further obstacles and leave `LANE_SPACING` between overlapping lanes.
 */
export function routeLanes(
  definition: WorkflowDefinition,
  positions: Record<string, Point>,
  sizes: Record<string, Size> = {},
): Record<string, number> {
  const rects = nodeRects(definition, positions, sizes);
  const { start, links } = diagramEdges(definition);
  const lanes: Record<string, number> = {};
  const taken: { y: number; left: number; right: number }[] = [];
  const entries = triggerNodes(definition).map(({ id }) => ({
    id: id + '>entry',
    from: id,
    to: START_BLOCK_ID,
    when: undefined,
  }));
  for (const edge of [...links, ...start, ...entries]) {
    const from = rects.get(edge.from);
    const to = rects.get(edge.to);
    if (!from || !to) continue;
    const offset =
      typeof edge.when === 'string' && 'source' in edge && edge.source?.type === 'switch'
        ? switchHandleY(caseIndex(edge.source, edge.when))
        : HANDLE_Y;
    const source = { x: from.x + NODE_WIDTH, y: from.y + offset };
    const target = { x: to.x, y: to.y + HANDLE_Y };
    const others = [...rects].filter(([id]) => id !== edge.from && id !== edge.to).map(([, rect]) => rect);

    const route = straightRoute(source, target);
    const blockers = others.filter((rect) => route.some((segment) => crosses(segment, rect)));
    if ('repeat' in edge && edge.repeat) blockers.push(from, to);
    if (blockers.length === 0) continue;

    const left = Math.min(source.x + EDGE_EXIT, target.x - EDGE_EXIT);
    const right = Math.max(source.x + EDGE_EXIT, target.x - EDGE_EXIT);
    let lane = Math.max(...blockers.map(bottomOf)) + LANE_GAP;
    // Since paths only descend, they end here.
    for (;;) {
      const node = others.find(
        (rect) =>
          rect.x < right &&
          rect.x + rect.width > left &&
          lane > rect.y - CLEARANCE &&
          lane < bottomOf(rect) + CLEARANCE,
      );
      if (node) {
        lane = bottomOf(node) + LANE_GAP;
        continue;
      }
      const other = taken.find(
        (item) => item.left < right && item.right > left && Math.abs(item.y - lane) < LANE_SPACING,
      );
      if (other) {
        lane = other.y + LANE_SPACING;
        continue;
      }
      break;
    }
    taken.push({ y: lane, left, right });
    lanes[edge.id] = lane;
  }
  return lanes;
}

export function detourPath(source: Point, target: Point, lane: number): [path: string, labelX: number, labelY: number] {
  const out = source.x + EDGE_EXIT;
  const into = target.x - EDGE_EXIT;
  const path = roundedPath(
    [source, { x: out, y: source.y }, { x: out, y: lane }, { x: into, y: lane }, { x: into, y: target.y }, target],
    CORNER,
  );
  return [path, (out + into) / 2, lane];
}
