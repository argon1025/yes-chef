import { describe, expect, it } from 'vitest';
import { START_BLOCK_ID } from '../workflow';
import { agent, condition, definitionOf, edges } from './fixtures';
import {
  blockPosition,
  COLUMN_GAP,
  layoutGraph,
  NODE_HEIGHT,
  NODE_WIDTH,
  nodePositions,
  ROW_GAP,
} from './layout';

const STEP = NODE_WIDTH + COLUMN_GAP;

describe('layoutGraph', () => {
  it('places nodes with the same ID as object prototype at base width', () => {
    const definition = definitionOf({
      nodes: [agent('__proto__'), agent('constructor'), agent('toString')],
      edges: edges('__proto__>constructor', 'constructor>toString'),
    });
    const positions = nodePositions(definition, {}, { avoidOverlap: true });
    expect(positions['__proto__']).toEqual({ x: 0, y: 0 });
    expect(positions.constructor).toEqual({ x: STEP, y: 0 });
    expect(positions.toString).toEqual({ x: STEP * 2, y: 0 });
  });
  it('splits links from left to right starting from the first node', () => {
    const definition = definitionOf({
      nodes: [agent('c'), agent('a'), agent('b')],
      edges: edges('a>b', 'b>c'),
      start: 'a',
    });

    expect(layoutGraph(definition)).toEqual({
      a: { x: 0, y: 0 },
      b: { x: STEP, y: 0 },
      c: { x: STEP * 2, y: 0 },
    });
  });

  it('places true branches at the same height, false branches below', () => {
    const definition = definitionOf({
      nodes: [condition('c'), agent('no'), agent('yes')],
      edges: edges('c>no:default', 'c>yes:match'),
    });

    const positions = layoutGraph(definition);

    expect(positions.yes).toEqual({ x: STEP, y: 0 });
    expect(positions.no).toEqual({ x: STEP, y: NODE_HEIGHT + ROW_GAP });
  });

  it('places nodes where branches reconnect at the end of the longest path', () => {
    const definition = definitionOf({
      nodes: [condition('c'), agent('t'), agent('m')],
      edges: edges('c>t:match', 't>m', 'c>m:default'),
    });

    expect(layoutGraph(definition).m?.x).toBe(STEP * 2);
  });

  it('places nodes not reached from the first node in order at the last column', () => {
    const definition = definitionOf({
      nodes: [agent('a'), agent('lone'), agent('b'), agent('other')],
      edges: edges('a>b'),
    });

    const positions = layoutGraph(definition);

    expect(positions.lone).toEqual({ x: STEP * 2, y: 0 });
    expect(positions.other).toEqual({ x: STEP * 2, y: NODE_HEIGHT + ROW_GAP });
  });

  it('keeps all nodes in a single column if no first node exists', () => {
    const definition = definitionOf({
      nodes: [agent('a'), agent('b')],
      start: 'missing',
    });

    expect(layoutGraph(definition)).toEqual({
      a: { x: 0, y: 0 },
      b: { x: 0, y: NODE_HEIGHT + ROW_GAP },
    });
  });

  it('lowers subsequent nodes by the height amount (to avoid overlap with drawn tasks)', () => {
    const definition = definitionOf({
      nodes: [condition('c'), agent('yes'), agent('no')],
      edges: edges('c>yes:match', 'c>no:default'),
    });

    const positions = layoutGraph(definition, {
      yes: { width: NODE_WIDTH, height: 300 },
    });

    expect(positions.no?.y).toBe(300 + ROW_GAP);
  });

  it('sets link width to the width of the widest node in that link', () => {
    const definition = definitionOf({
      nodes: [agent('a'), agent('b'), agent('c')],
      edges: edges('a>b', 'b>c'),
    });

    const positions = layoutGraph(definition, {
      b: { width: 400, height: NODE_HEIGHT },
    });

    expect(positions.c?.x).toBe(STEP + 400 + COLUMN_GAP);
  });

  it('terminates on cyclic graphs and ignores back edges when assigning layers', () => {
    const definition = definitionOf({
      nodes: [agent('a'), agent('b')],
      edges: edges('a>b', 'b>a'),
    });

    expect(layoutGraph(definition)).toEqual({
      a: { x: 0, y: 0 },
      b: { x: STEP, y: 0 },
    });
  });

  it('skips connection to non-existent node', () => {
    const definition = definitionOf({
      nodes: [agent('a')],
      edges: edges('a>ghost'),
    });

    expect(layoutGraph(definition)).toEqual({ a: { x: 0, y: 0 } });
  });
});

describe('nodePositions', () => {
  it('evaluates overlap based on height after front card movement', () => {
    const definition = definitionOf({
      nodes: [
        agent('a', { ui: { x: 0, y: 0 } }),
        agent('b', { ui: { x: 180, y: 10 } }),
        agent('c', { ui: { x: 360, y: 160 } }),
      ],
    });
    const positions = nodePositions(
      definition,
      { a: { width: 280, height: 180 }, b: { width: 280, height: 100 } },
      { avoidOverlap: true },
    );
    expect(positions.b?.y).toBe(180 + ROW_GAP);
    expect(positions.c?.y).toBe(180 + ROW_GAP + 100 + ROW_GAP);
    expect(definition.nodes[2]?.ui?.y).toBe(160);
  });
  const definition = definitionOf({
    nodes: [
      agent('a', { ui: { x: 10, y: 20 } }),
      agent('b', { ui: { x: 10, y: 100 } }),
      agent('c'),
    ],
    edges: edges('a>c'),
  });

  it('places node at specified position if available, otherwise at auto-placement position', () => {
    const positions = nodePositions(definition, {}, { avoidOverlap: false });

    expect(positions.a).toEqual({ x: 10, y: 20 });
    expect(positions.c).toEqual({ x: STEP, y: 0 });
  });

  it('keeps read-only node from being pushed down when overlapping with higher node', () => {
    const sizes = { a: { width: NODE_WIDTH, height: 200 } };

    expect(nodePositions(definition, sizes, { avoidOverlap: true }).b).toEqual({
      x: 10,
      y: 20 + 200 + ROW_GAP,
    });
    expect(nodePositions(definition, sizes, { avoidOverlap: false }).b).toEqual(
      { x: 10, y: 100 },
    );
  });

  it('pushes down nodes that overlap again in sequence', () => {
    const stacked = definitionOf({
      nodes: [
        agent('a', { ui: { x: 0, y: 0 } }),
        agent('b', { ui: { x: 0, y: 80 } }),
        agent('c', { ui: { x: 0, y: 160 } }),
      ],
    });

    const positions = nodePositions(
      stacked,
      { a: { width: NODE_WIDTH, height: 150 } },
      { avoidOverlap: true },
    );

    expect(positions.b?.y).toBe(150 + ROW_GAP);
    expect(positions.c?.y).toBe(150 + ROW_GAP + NODE_HEIGHT + ROW_GAP);
  });

  it('does not push nodes that do not overlap side by side', () => {
    const apart = definitionOf({
      nodes: [
        agent('a', { ui: { x: 0, y: 0 } }),
        agent('b', { ui: { x: NODE_WIDTH + 1, y: 10 } }),
      ],
    });

    const positions = nodePositions(
      apart,
      { a: { width: NODE_WIDTH, height: 400 } },
      { avoidOverlap: true },
    );

    expect(positions.b).toEqual({ x: NODE_WIDTH + 1, y: 10 });
  });
});

describe('sets starting block position', () => {
  it('places node one unit left of leftmost node at same height as first node', () => {
    const definition = definitionOf({
      nodes: [agent('a'), condition('c'), agent('b')],
      edges: edges('a>c', 'c>b:default'),
    });

    const positions = nodePositions(definition, {}, { avoidOverlap: false });

    expect(positions[START_BLOCK_ID]).toEqual({ x: -STEP, y: 0 });
    expect(positions.a).toEqual({ x: 0, y: 0 });
  });

  it('aligns to height of first node if present, otherwise to highest node', () => {
    const definition = definitionOf({
      start: 'b',
      nodes: [
        agent('a', { ui: { x: 100, y: 40 } }),
        agent('b', { ui: { x: 400, y: 300 } }),
      ],
    });

    expect(
      blockPosition(definition, {
        a: { x: 100, y: 40 },
        b: { x: 400, y: 300 },
      }),
    ).toEqual({ x: 100 - STEP, y: 300 });
    expect(
      blockPosition(
        { ...definition, start: '' },
        { a: { x: 100, y: 40 }, b: { x: 400, y: 300 } },
      ),
    ).toEqual({ x: 100 - STEP, y: 40 });
  });

  it('returns a block even when no node exists', () => {
    const positions = nodePositions(
      definitionOf({ nodes: [] }),
      {},
      { avoidOverlap: false },
    );

    expect(positions).toEqual({
      [START_BLOCK_ID]: { x: -STEP, y: 0 },
      '@trigger:t1': { x: -STEP * 2, y: 0 },
    });
  });

  it('keeps the node at the position specified in ui.start', () => {
    const definition = {
      ...definitionOf({ nodes: [agent('a')] }),
      ui: {
        icon: { name: 'workflow', color: 'grey' },
        start: { x: 30, y: -50 },
      },
    };

    expect(
      nodePositions(definition, {}, { avoidOverlap: false })[START_BLOCK_ID],
    ).toEqual({ x: 30, y: -50 });
  });
});
