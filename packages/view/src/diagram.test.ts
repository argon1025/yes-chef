import { describe, it, expect } from 'vitest';
import { layers } from './diagram';

describe('layers', () => {
  it('selects the longer path and excludes the edge that closes the loop', () => {
    const link = (from: string, to: string) => ({ from, to });
    const loop = link('d', 'a');
    const { back, depth, order } = layers(
      ['a'],
      [
        link('a', 'd'),
        link('a', 'b'),
        link('b', 'c'),
        link('c', 'd'),
        loop,
        link('x', 'y'),
      ],
    );
    expect([...order]).toEqual(['a', 'd', 'b', 'c']);
    expect([...back]).toEqual([loop]);
    expect(depth.get('d')).toBe(3);
    expect(depth.has('x')).toBe(false);
  });
  it('handles long flows without exceeding the call stack limit', () => {
    const path = Array.from({ length: 20_000 }, (_, i) => ({
      from: String(i),
      to: String(i + 1),
    }));
    expect(layers(['0'], path).depth.get(String(path.length))).toBe(
      path.length,
    );
  });
});
