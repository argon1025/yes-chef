import { own } from '../json';
import { layers, type Box as Rect, type Point, type Size } from '../diagram';
export type { Point, Size } from '../diagram';
import type { WorkflowDefinition, SwitchNode, EdgeDefinition } from '@yes-chef/core/api';
import { triggerNodes, nodeById, START_BLOCK_ID } from '../workflow';

export function roundPoint({ x, y }: Point): Point {
  return { x: Math.round(x), y: Math.round(y) };
}

export const NODE_WIDTH = 304;
export const NODE_HEIGHT = 86;
export const HANDLE_Y = 29;
export const COLUMN_GAP = 72;
export const ROW_GAP = 32;

const DEFAULT_SIZE: Size = { width: NODE_WIDTH, height: NODE_HEIGHT };

export const switchHandleY = (index: number) => 108 + 28 * index;
export function caseIndex(node: SwitchNode, id: string) {
  return id === 'default' ? node.cases.length : node.cases.findIndex((entry) => entry.id === id);
}

/**
 * Automatic node positioning based on the longest path traversal starting from the first node. Cycle connections
 * are not used for determining node levels. Within a level, nodes are aligned to the height of their preceding
 * nodes, but descend below if they overlap with nodes above. Nodes not reached from the first node are stacked in
 * the last column in order of definition.
 */
export function layoutGraph(definition: WorkflowDefinition, sizes: Record<string, Size> = {}): Record<string, Point> {
  const known = new Set(definition.nodes.map((n) => n.id));
  const sizeOf = (id: string) => own(sizes, id) ?? DEFAULT_SIZE;

  const switches = new Map(definition.nodes.filter((n) => n.type === 'switch').map((n) => [n.id, n]));
  function rank({ from, when }: EdgeDefinition) {
    const node = switches.get(from);
    return node && typeof when === 'string' ? caseIndex(node, when) : 1;
  }
  const sorted = definition.edges
    .filter((edge) => !edge.repeat && known.has(edge.from) && known.has(edge.to))
    .sort((a, b) => rank(a) - rank(b));
  const { order, depth, before } = layers(known.has(definition.start) ? [definition.start] : [], sorted);
  const columns: string[][] = [];
  for (const id of order) (columns[depth.get(id)!] ??= []).push(id);
  const unreachable = [...known].filter((id) => !order.has(id));

  const positions: Record<string, Point> = Object.create(null);
  const place = (column: string[], x: number, desired: (id: string) => number) => {
    let bottom: number | null = null;
    for (const id of column) {
      const y = Math.max(desired(id), bottom === null ? -Infinity : bottom + ROW_GAP);
      positions[id] = { x, y };
      bottom = y + sizeOf(id).height;
    }
    return Math.max(...column.map((id) => sizeOf(id).width));
  };

  let x = 0;
  for (const column of columns) {
    // Aligns to the average height of preceding nodes. If equal, follows the order of first encounter (left branch
    // takes precedence).
    const desired = (id: string) => {
      const ys = (before.get(id) ?? []).map((from) => positions[from]?.y ?? 0);
      return ys.length === 0 ? 0 : Math.round(ys.reduce((a, b) => a + b) / ys.length);
    };
    const ordered = [...column].sort((a, b) => desired(a) - desired(b));
    x += place(ordered, x, desired) + COLUMN_GAP;
  }
  if (unreachable.length > 0) place(unreachable, x, () => 0);

  return positions;
}

/**
 * Auto-placement position of the start block. Place it vertically between the trigger and the first node. Align the
 * left side of the first node with the left edge of the block, offset by `COLUMN_GAP`, and align the top of the first
 * node with the top boundary. The output point of the block and the input point of the first node share the same
 * height (`HANDLE_Y`), resulting in a straight line connection. If there's no first node, align with the topmost
 * node. If no nodes exist, align with 0. `positions` represents the node positions (`layoutGraph`, or manually
 * specified positions).
 */
export function blockPosition(definition: WorkflowDefinition, positions: Record<string, Point>): Point {
  const points = definition.nodes.flatMap((node) => {
    const point = own(positions, node.id);
    return point ? [point] : [];
  });
  const lowest = (values: number[]) => (values.length > 0 ? Math.min(...values) : 0);
  const start = nodeById(definition, definition.start) ? own(positions, definition.start) : undefined;
  return {
    x: lowest(points.map((point) => point.x)) - NODE_WIDTH - COLUMN_GAP,
    y: start?.y ?? lowest(points.map((point) => point.y)),
  };
}

// Attach the trigger vertically to the left of the start block. Nodes manually placed will remain fixed when added
// later.
export function entryPositions(
  definition: WorkflowDefinition,
  positions: Record<string, Point>,
  sizes: Record<string, Size>,
  arrange = false,
) {
  const start = (!arrange && definition.ui?.start) || blockPosition(definition, positions);
  const entries = triggerNodes(definition);
  const height = (id: string) => own(sizes, id)?.height ?? NODE_HEIGHT;
  const gap = entries.length ? (entries.length - 1) * ROW_GAP : 0;
  const total = entries.reduce((sum, { id }) => sum + height(id), gap);
  let y = start.y - Math.round((total - height(entries[0]?.id ?? '')) / 2);
  // Use the vertical span already occupied by the workflow before growing the graph around the entry point.
  if (entries.length > 1) {
    const bottom = Math.max(
      start.y + height(START_BLOCK_ID),
      ...definition.nodes.map(({ id }) => (own(positions, id)?.y ?? start.y) + height(id)),
    );
    y = Math.max(y, Math.min(start.y, bottom - total));
  }
  const fixed = arrange
    ? []
    : [
        ...entries.flatMap(({ trigger, id }) =>
          trigger.ui ? [{ ...trigger.ui, width: NODE_WIDTH, height: height(id) }] : [],
        ),
        ...definition.nodes.flatMap(({ id }) => {
          const point = own(positions, id);
          return point ? [{ ...point, ...(own(sizes, id) ?? DEFAULT_SIZE) }] : [];
        }),
      ];
  const result: Record<string, Point> = { [START_BLOCK_ID]: start };
  for (const { trigger, id } of entries) {
    if (!arrange && trigger.ui) {
      result[id] = trigger.ui;
      continue;
    }
    const point = freeSpot({ x: start.x - NODE_WIDTH - COLUMN_GAP, y, width: NODE_WIDTH, height: height(id) }, fixed);
    result[id] = point;
    y = point.y + height(id) + ROW_GAP;
  }
  return result;
}

export function nodePositions(
  definition: WorkflowDefinition,
  sizes: Record<string, Size>,
  { avoidOverlap }: { avoidOverlap: boolean },
): Record<string, Point> {
  const auto = layoutGraph(definition, sizes);
  const positions: Record<string, Point> = Object.create(null);
  for (const node of definition.nodes) {
    positions[node.id] = node.ui ? { x: node.ui.x, y: node.ui.y } : (auto[node.id] ?? { x: 0, y: 0 });
  }
  Object.assign(positions, entryPositions(definition, positions, sizes));
  if (avoidOverlap) {
    const placed: Rect[] = [];
    const boxes = [...nodeRects(definition, positions, sizes)].sort(([, a], [, b]) => a.y - b.y || a.x - b.x);
    for (const [id, box] of boxes) {
      const point = freeSpot(box, placed);
      positions[id] = point;
      placed.push({ ...box, ...point });
    }
  }
  return positions;
}

export function nodeRects(
  definition: WorkflowDefinition,
  positions: Record<string, Point>,
  sizes: Record<string, Size>,
) {
  const rects = new Map<string, Rect>();
  for (const id of [
    START_BLOCK_ID,
    ...triggerNodes(definition).map((n) => n.id),
    ...definition.nodes.map((node) => node.id),
  ]) {
    const point = own(positions, id);
    if (point) rects.set(id, { ...point, ...(own(sizes, id) ?? DEFAULT_SIZE) });
  }
  return rects;
}

// Check both above and below the original position for the preceding card.
export function freeSpot(rect: Rect, others: readonly Rect[]): Point {
  let { y } = rect;
  for (let moved = true; moved;) {
    moved = false;
    for (const other of others) {
      const besides = other.x < rect.x + rect.width && rect.x < other.x + other.width;
      const near = other.y < y + rect.height + ROW_GAP && y < other.y + other.height + ROW_GAP;
      if (besides && near) {
        y = other.y + other.height + ROW_GAP;
        moved = true;
      }
    }
  }
  return { x: rect.x, y };
}
