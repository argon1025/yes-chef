export type Point = { x: number; y: number };
export type Size = { width: number; height: number };
export type Box = Point & Size;
export type Link = { from: string; to: string };

// Computes the longest path in topological order, excluding reverse edges. Iteratively traverses the path to
// ensure the agent's provided path does not exhaust the call stack.
export function layers<T extends Link>(roots: Iterable<string>, links: readonly T[]) {
  const next = Map.groupBy(links, (link) => link.from);
  const order = new Set<string>(),
    open = new Set<string>();
  const back = new Set<T>(),
    before = new Map<string, string[]>();
  const finished: string[] = [];
  const enter = (id: string) => {
    open.add(id);
    order.add(id);
    return { id, edges: (next.get(id) ?? []).values() };
  };
  for (const root of roots) {
    if (order.has(root)) continue;
    const stack = [enter(root)];
    while (stack.length) {
      const { id, edges } = stack.at(-1)!;
      const link = edges.next().value;
      if (!link) {
        open.delete(id);
        finished.push(id);
        stack.pop();
      } else if (open.has(link.to)) back.add(link);
      else {
        const parents = before.get(link.to) ?? [];
        parents.push(id);
        before.set(link.to, parents);
        if (!order.has(link.to)) stack.push(enter(link.to));
      }
    }
  }
  const depth = new Map<string, number>();
  for (const id of finished.reverse()) {
    let value = 0;
    for (const parent of before.get(id) ?? []) value = Math.max(value, depth.get(parent)! + 1);
    depth.set(id, value);
  }
  return { order, before, depth, back };
}

// Sets the upper bound of corner radius to half the length of the shorter adjacent segment.
export function roundedPath(points: readonly Point[], radius: number) {
  const first = points[0];
  if (!first) return '';
  let path = `M ${first.x} ${first.y}`;
  for (let i = 1; i < points.length; i++) {
    const point = points[i]!,
      next = points[i + 1],
      prev = points[i - 1]!;
    if (!next) return path + ` L ${point.x} ${point.y}`;
    const distance = (p: Point) => Math.hypot(p.x - point.x, p.y - point.y);
    const r = Math.min(radius, distance(prev) / 2, distance(next) / 2);
    const toward = (p: Point) => {
      const k = r === 0 ? 0 : r / distance(p);
      return `${point.x + (p.x - point.x) * k} ${point.y + (p.y - point.y) * k}`;
    };
    path += ` L ${toward(prev)} Q ${point.x} ${point.y} ${toward(next)}`;
  }
  return path;
}
