import { describe, expect, it } from 'vitest';
import { START_EDGE_ID, START_BLOCK_ID } from '../workflow';
import { agent, condition, definitionOf, edges } from './fixtures';
import { layoutGraph, NODE_HEIGHT, NODE_WIDTH, ROW_GAP } from './layout';
import {
  detourPath,
  EDGE_EXIT,
  LANE_GAP,
  LANE_SPACING,
  routeLanes,
} from './route';

/** Condition skips one step: Review → Is it a PR? → [True] Edit → Report, [False] Report. */
const SKIP = definitionOf({
  nodes: [agent('review'), condition('mine'), agent('fix'), agent('report')],
  edges: edges(
    'review>mine',
    'mine>fix:match',
    'fix>report',
    'mine>report:default',
  ),
});

describe('routeLanes', () => {
  it('does not change the path if no blocking node exists', () => {
    const chain = definitionOf({
      nodes: [agent('a'), agent('b'), agent('c')],
      edges: edges('a>b', 'b>c'),
    });

    expect(routeLanes(chain, layoutGraph(chain))).toEqual({});
  });

  it('routes connections through the gap below the passing node', () => {
    const positions = layoutGraph(SKIP);

    // When four nodes are arranged in a line, a false connection passes through the edit node's box.
    expect(new Set(Object.values(positions).map((point) => point.y))).toEqual(
      new Set([0]),
    );
    expect(routeLanes(SKIP, positions)).toEqual({
      'mine>report:default': NODE_HEIGHT + LANE_GAP,
    });
    expect(LANE_GAP).toBeLessThan(ROW_GAP);
  });

  it('routes connections down to the height below the drawn node', () => {
    const sizes = { fix: { width: NODE_WIDTH, height: 300 } };

    expect(routeLanes(SKIP, layoutGraph(SKIP, sizes), sizes)).toEqual({
      'mine>report:default': 300 + LANE_GAP,
    });
  });

  it('treats unassigned positions with the same rules', () => {
    const positions = {
      review: { x: 0, y: 0 },
      mine: { x: 300, y: 0 },
      fix: { x: 620, y: 40 },
      report: { x: 1000, y: 0 },
    };

    expect(routeLanes(SKIP, positions)).toEqual({
      'mine>report:default': 40 + NODE_HEIGHT + LANE_GAP,
    });
  });

  it('if a length extends to another node below, it descends to that node', () => {
    const definition = definitionOf({
      nodes: [agent('a'), agent('middle'), agent('b'), agent('below')],
      edges: edges('a>b'),
    });
    const positions = {
      a: { x: 0, y: 0 },
      middle: { x: 300, y: 0 },
      b: { x: 600, y: 0 },
      below: { x: 350, y: NODE_HEIGHT + 10 },
    };

    expect(routeLanes(definition, positions)).toEqual({
      'a>b': NODE_HEIGHT + 10 + NODE_HEIGHT + LANE_GAP,
    });
  });

  it('two reciprocal connections do not overlap at the same height', () => {
    const definition = definitionOf({
      nodes: [agent('p'), agent('q'), agent('m'), agent('t1'), agent('t2')],
      edges: edges('p>t1', 'q>t2'),
    });
    const positions = {
      q: { x: -300, y: 0 },
      p: { x: 0, y: 0 },
      m: { x: 300, y: 0 },
      t1: { x: 600, y: 0 },
      t2: { x: 900, y: 0 },
    };

    const lanes = routeLanes(definition, positions);

    expect(lanes['p>t1']).toBe(NODE_HEIGHT + LANE_GAP);
    expect(lanes['q>t2']).toBe(NODE_HEIGHT + LANE_GAP + LANE_SPACING);
  });

  it('bypasses nodes between the start block and the first node', () => {
    const definition = definitionOf({
      start: 'b',
      nodes: [agent('a'), agent('b')],
    });
    const positions = {
      [START_BLOCK_ID]: { x: 0, y: 0 },
      a: { x: 300, y: 0 },
      b: { x: 600, y: 0 },
    };

    expect(routeLanes(definition, positions)).toEqual({
      [START_EDGE_ID]: NODE_HEIGHT + LANE_GAP,
    });
  });

  it('other connections are seen as boxes crossing the start block and descend below them', () => {
    const definition = definitionOf({
      start: '',
      nodes: [agent('p'), agent('q')],
      edges: edges('p>q'),
    });
    const positions = {
      p: { x: 0, y: 0 },
      [START_BLOCK_ID]: { x: 300, y: 0 },
      q: { x: 600, y: 0 },
    };
    const sizes = { [START_BLOCK_ID]: { width: NODE_WIDTH, height: 200 } };

    expect(routeLanes(definition, positions, sizes)).toEqual({
      'p>q': 200 + LANE_GAP,
    });
  });

  it('connections following an unknown node are skipped', () => {
    expect(routeLanes(SKIP, { review: { x: 0, y: 0 } })).toEqual({});
  });
});

describe('detourPath', () => {
  it('descends from output slightly, follows the path, ascends before input, and places the name on the path', () => {
    const [path, labelX, labelY] = detourPath(
      { x: 520, y: 48 },
      { x: 900, y: 34 },
      84,
    );

    expect(path.startsWith('M 520 48')).toBe(true);
    expect(path.endsWith('L 900 34')).toBe(true);
    // Two points where the path bends (vertices of a rounded bend) are at the same height as the path.
    expect(path).toContain(`Q ${520 + EDGE_EXIT} 84`);
    expect(path).toContain(`Q ${900 - EDGE_EXIT} 84`);
    expect([labelX, labelY]).toEqual([
      (520 + EDGE_EXIT + 900 - EDGE_EXIT) / 2,
      84,
    ]);
  });
});
