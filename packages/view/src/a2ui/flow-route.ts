import { edgeKey, type FlowEdge } from './flow';

import type { Box, Point } from '../diagram';
export const BACK_GAP = 16;
export const LANE_GAP = 10;
/**
 * The gap distance (in px) between columns, placed to the side of a node. With a column spacing of 200px and a
 * maximum node width of 180px, the gap is at least 20px.
 */
export const SIDE_GAP = 10;

const bottom = (box: Box) => box.y + box.height;
const middle = (box: Box) => box.y + box.height / 2;
const center = (box: Box) => box.x + box.width / 2;

// When another node is below, it detours across the columns. Shorter loops are placed first.
export function routeBackEdges(boxes: ReadonlyMap<string, Box>, edges: readonly FlowEdge[]): Map<string, Point[]> {
  const all = [...boxes.values()];
  const columns = Map.groupBy(all, (box) => box.x);
  const inColumn = (x: number) => columns.get(x)!;
  const hasBelow = (box: Box) => inColumn(box.x).some((other) => other !== box && other.y > box.y);
  const spanOf = ({ from, to }: FlowEdge) => {
    const xs = [boxes.get(from)!.x, boxes.get(to)!.x];
    return [Math.min(...xs), Math.max(...xs)] as const;
  };
  const width = (edge: FlowEdge) => spanOf(edge)[1] - spanOf(edge)[0];

  const lanes: { span: readonly [number, number]; y: number }[] = [];
  const routes = new Map<string, Point[]>();
  const placed = edges.filter((edge) => boxes.has(edge.from) && boxes.has(edge.to)).sort((a, b) => width(a) - width(b));

  for (const edge of placed) {
    const from = boxes.get(edge.from)!;
    const to = boxes.get(edge.to)!;
    const span = spanOf(edge);
    const floor =
      edge.from === edge.to
        ? bottom(from)
        : Math.max(...all.filter((box) => box.x >= span[0] && box.x <= span[1]).map(bottom));
    const clash = (y: number) =>
      lanes.find((lane) => lane.span[0] <= span[1] && span[0] <= lane.span[1] && Math.abs(lane.y - y) < LANE_GAP);
    let y = floor + BACK_GAP;
    for (let near = clash(y); near; near = clash(y)) y = near.y + LANE_GAP;
    lanes.push({ span, y });

    if (edge.from === edge.to) {
      const out = from.x + (from.width * 2) / 3;
      const back = from.x + from.width / 3;
      routes.set(edgeKey(edge), [
        { x: out, y: bottom(from) },
        { x: out, y },
        { x: back, y },
        { x: back, y: bottom(from) },
      ]);
      continue;
    }

    const right = Math.max(...inColumn(from.x).map((box) => box.x + box.width)) + SIDE_GAP;
    function descend(box: Box, x: number, exit: number): Point[] {
      if (!hasBelow(box))
        return [
          { x: center(box), y: bottom(box) },
          { x: center(box), y },
        ];
      return [
        { x: exit, y: middle(box) },
        { x, y: middle(box) },
        { x, y },
      ];
    }
    const leave = descend(from, right, from.x + from.width);
    const enter = descend(to, to.x - SIDE_GAP, to.x);
    routes.set(edgeKey(edge), [...leave, ...enter.reverse()]);
  }
  return routes;
}
