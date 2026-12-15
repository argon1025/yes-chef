import { own } from '../json';
/**
 * Function that places a new node while maintaining the position of existing nodes. Nodes without a `ui` position are
 * laid out automatically, so adding, connecting, or removing nodes can alter automatic layout and cause nodes to
 * move. The current coordinates are saved before editing (`pinNodes`), and layout is only reapplied when the user
 * clicks the "automatic layout" button. The start node follows the same rule, being recorded in the workflow's
 * `ui.start`. It is not saved during loading, as otherwise unchanged workflows would appear modified.
 */
import type { NodeDefinition, WorkflowDefinition } from '@yes-chef/core/api';
import { START_BLOCK_ID, triggerNodes } from '../workflow';
import type { Box as Rect } from '../diagram';
import { freeSpot, COLUMN_GAP, NODE_WIDTH, ROW_GAP, roundPoint, type Point, type Size } from './layout';

interface Viewport extends Point {
  zoom: number;
}

type Positions = Record<string, Point>;

// Prefer the moved position, then the saved one, then the automatic layout. Round only positions that change. If
// nothing moved, return the same definition so the editor does not treat it as edited.
export function moveNodes(definition: WorkflowDefinition, moved: Positions, shown: Positions): WorkflowDefinition {
  const point = (id: string, current?: Point) => {
    const next = own(moved, id) ?? current ?? own(shown, id);
    if (!next || next === current) return current;
    const rounded = roundPoint(next);
    return current?.x === rounded.x && current.y === rounded.y ? current : rounded;
  };
  const nodes = definition.nodes.map((node) => {
    const ui = point(node.id, node.ui);
    return ui === node.ui ? node : { ...node, ui };
  });
  const start = point(START_BLOCK_ID, definition.ui?.start);
  const startChanged = start !== definition.ui?.start;
  const changed = nodes.some((node, i) => node !== definition.nodes[i]);
  const sources = triggerNodes(definition).map(({ id, trigger }) => {
    const ui = point(id, trigger.ui);
    return ui === trigger.ui ? trigger : { ...trigger, ui };
  });
  const sourcesChanged = sources.some((trigger, i) => trigger !== definition.triggers[i]);
  if (!startChanged && !changed && !sourcesChanged) return definition;
  return {
    ...definition,
    ...(sourcesChanged && { triggers: sources }),
    ...(changed && { nodes }),
    ...(startChanged && { ui: { ...definition.ui, start } }),
  };
}
export const pinNodes = (definition: WorkflowDefinition, shown: Positions) => moveNodes(definition, {}, shown);
export const arrangeNodes = (definition: WorkflowDefinition, positions: Positions) =>
  moveNodes(definition, positions, {});

// The first node added becomes the start node. Later nodes go to the right of the rightmost one, and the user
// connects them.
export function addNode(definition: WorkflowDefinition, node: NodeDefinition): WorkflowDefinition {
  let right = definition.ui?.start;
  for (const { ui } of definition.nodes) if (ui && (!right || ui.x > right.x)) right = ui;
  const added = right ? { ...node, ui: { x: right.x + NODE_WIDTH + COLUMN_GAP, y: right.y } } : node;
  return {
    ...definition,
    start: definition.nodes.length ? definition.start : node.id,
    nodes: [...definition.nodes, added],
  };
}

export function changesLayout(before: WorkflowDefinition, after: WorkflowDefinition): boolean {
  return (
    before.triggers.length !== after.triggers.length ||
    before.start !== after.start ||
    before.edges !== after.edges ||
    before.nodes.length !== after.nodes.length ||
    before.nodes.some((node, index) => node.id !== after.nodes[index]?.id)
  );
}

export function placeAfter({
  source,
  when,
  size,
  others,
}: {
  source: Rect;
  when?: boolean;
  size: Size;
  others: readonly Rect[];
}): Point {
  const x = source.x + source.width + COLUMN_GAP;
  const middle = source.y + source.height / 2;
  const y = when === undefined ? source.y : when ? middle - ROW_GAP / 2 - size.height : middle + ROW_GAP / 2;
  return freeSpot({ x, y, ...size }, others);
}

export function panToShow(viewport: Viewport, view: Size, rect: Rect, margin = 40): Viewport | null {
  const { zoom } = viewport;
  const shift = (start: number, length: number, offset: number, room: number) => {
    const from = start * zoom + offset;
    const to = (start + length) * zoom + offset;
    if (to - from > room - margin * 2 || from < margin) return margin - from;
    if (to > room - margin) return room - margin - to;
    return 0;
  };
  const dx = shift(rect.x, rect.width, viewport.x, view.width);
  const dy = shift(rect.y, rect.height, viewport.y, view.height);
  if (dx === 0 && dy === 0) return null;
  return { x: viewport.x + dx, y: viewport.y + dy, zoom };
}
