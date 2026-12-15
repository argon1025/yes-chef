import { roundedPath, type Box, type Point } from '../diagram';
import { describe, expect, it } from 'vitest';
import { BACK_GAP, LANE_GAP, SIDE_GAP, routeBackEdges } from './flow-route';

const box = (x: number, y: number, width = 120, height = 36): Box => ({
  x,
  y,
  width,
  height,
});

/** Checks if a line segment passes through the interior of a node box. Touching the border does not count. */
function crosses(a: Point, b: Point, { x, y, width, height }: Box): boolean {
  const [left, right] = [Math.min(a.x, b.x), Math.max(a.x, b.x)];
  const [top, bottom] = [Math.min(a.y, b.y), Math.max(a.y, b.y)];
  return left < x + width && right > x && top < y + height && bottom > y;
}

function expectClear(points: readonly Point[], boxes: Map<string, Box>) {
  for (let i = 1; i < points.length; i++) {
    for (const [id, area] of boxes) {
      expect(
        crosses(points[i - 1]!, points[i]!, area),
        `Segment ${i} crosses ${id}`,
      ).toBe(false);
    }
  }
}

/**
 * Actual screen retry loop: after inventory deduction, retry appears above, and processing complete appears
 * below.
 */
const RETRY_ABOVE = new Map([
  ['worker', box(600, 0)],
  ['stock', box(800, 0)],
  ['retry', box(1000, -40, 100)],
  ['done', box(1000, 40, 140)],
]);
const RETRY = { from: 'retry', to: 'stock' };

describe('routeBackEdges', () => {
  it('moves right through gap below start node, drops down into gap between columns, then returns to lowest node below traversed column', () => {
    const points = routeBackEdges(RETRY_ABOVE, [RETRY]).get('retry->stock')!;

    const lane = 76 + BACK_GAP; // Below the processing complete entry.
    const gutter = 1140 + SIDE_GAP; // To the right of the widest processing complete entry in that column.
    expect(points).toEqual([
      { x: 1100, y: -22 },
      { x: gutter, y: -22 },
      { x: gutter, y: lane },
      { x: 860, y: lane },
      { x: 860, y: 36 },
    ]);
    expectClear(points, RETRY_ABOVE);
  });

  it('keeps dropping down directly from start node if below is empty', () => {
    const boxes = new Map([
      ['stock', box(800, 0)],
      ['done', box(1000, -40, 140)],
      ['retry', box(1000, 40, 100)],
    ]);

    const points = routeBackEdges(boxes, [RETRY]).get('retry->stock')!;

    const lane = 76 + BACK_GAP;
    expect(points).toEqual([
      { x: 1050, y: 76 },
      { x: 1050, y: lane },
      { x: 860, y: lane },
      { x: 860, y: 36 },
    ]);
    expectClear(points, boxes);
  });

  it('keeps climbing up through gap from node below destination, then moves left', () => {
    const boxes = new Map([
      ['stock', box(800, -40)],
      ['audit', box(800, 40)],
      ['retry', box(1000, 0, 100)],
    ]);

    const points = routeBackEdges(boxes, [RETRY]).get('retry->stock')!;

    const lane = 76 + BACK_GAP; // Below the gratitude record.
    const gutter = 800 - SIDE_GAP;
    expect(points).toEqual([
      { x: 1050, y: 36 },
      { x: 1050, y: lane },
      { x: gutter, y: lane },
      { x: gutter, y: -22 },
      { x: 800, y: -22 },
    ]);
    expectClear(points, boxes);
  });

  it('keeps detouring below to avoid overlapping path, places short loop inside', () => {
    const boxes = new Map([
      ['a', box(0, 0)],
      ['b', box(200, 0)],
      ['c', box(400, 0)],
      ['d', box(600, 0)],
      ['e', box(800, 0)],
    ]);

    const routes = routeBackEdges(boxes, [
      { from: 'c', to: 'a' },
      { from: 'c', to: 'b' },
      { from: 'e', to: 'd' },
    ]);
    const laneOf = (key: string) => routes.get(key)![1]!.y;

    expect(laneOf('c->b')).toBe(36 + BACK_GAP);
    expect(laneOf('c->a')).toBe(36 + BACK_GAP + LANE_GAP);
    // When crossing a non-overlapping column, place it at the same height.
    expect(laneOf('e->d')).toBe(36 + BACK_GAP);
  });

  it('keeps drawing small loop directly below the node if self-connection', () => {
    const boxes = new Map([
      ['q', box(200, -40)],
      ['r', box(200, 40)],
    ]);

    const points = routeBackEdges(boxes, [{ from: 'q', to: 'q' }]).get('q->q')!;

    const lane = -4 + BACK_GAP;
    expect(points).toEqual([
      { x: 280, y: -4 },
      { x: 280, y: lane },
      { x: 240, y: lane },
      { x: 240, y: -4 },
    ]);
    expectClear(points, boxes);
  });

  it('skips routing edges attached to nodes with unknown dimensions', () => {
    expect(
      routeBackEdges(RETRY_ABOVE, [{ from: 'ghost', to: 'stock' }]).size,
    ).toBe(0);
  });
});

describe('roundedPath', () => {
  it('returns a smooth SVG path by curving corners', () => {
    expect(
      roundedPath(
        [
          { x: 0, y: 0 },
          { x: 0, y: 20 },
          { x: 30, y: 20 },
        ],
        6,
      ),
    ).toBe('M 0 0 L 0 14 Q 0 20 6 20 L 30 20');
  });

  it('reduces radius to half the line segment length', () => {
    expect(
      roundedPath(
        [
          { x: 0, y: 0 },
          { x: 0, y: 4 },
          { x: 30, y: 4 },
        ],
        6,
      ),
    ).toBe('M 0 0 L 0 2 Q 0 4 2 4 L 30 4');
  });
});
