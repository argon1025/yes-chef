import { describe, expect, it } from 'vitest';
import { START_BLOCK_ID } from '../workflow';
import { agent, definitionOf, edges } from './fixtures';
import type { Box as Rect } from '../diagram';
import {
  entryPositions,
  freeSpot,
  COLUMN_GAP,
  NODE_WIDTH,
  ROW_GAP,
} from './layout';
import {
  arrangeNodes,
  changesLayout,
  panToShow,
  pinNodes,
  placeAfter,
} from './place';

describe('pinNodes', () => {
  it('keeps existing trigger and start block positions when adding new triggers', () => {
    const definition = definitionOf({
      triggers: [
        { id: 'a', on: 'manual' },
        { id: 'b', on: 'manual' },
      ],
    });
    const before = entryPositions(definition, {}, {});
    const pinned = pinNodes(definition, before);
    expect(pinned.triggers.map((t) => t.ui)).toEqual([
      before['@trigger:a'],
      before['@trigger:b'],
    ]);
    pinned.triggers.push({ id: 'c', on: 'manual' });
    const after = entryPositions(pinned, {}, {});
    expect(after).toMatchObject(before);
    expect(after['@trigger:c']!.y).toBeGreaterThan(after['@trigger:b']!.y);
  });

  it('assigns integer position to nodes with no slot only in visible slots', () => {
    const definition = definitionOf({
      nodes: [agent('a'), agent('b', { ui: { x: 5, y: 5 } }), agent('c')],
    });

    const pinned = pinNodes(definition, {
      a: { x: 0.4, y: 10.6 },
      b: { x: 99, y: 99 },
      c: { x: 360, y: 0 },
    });

    expect(pinned.nodes.map((node) => node.ui)).toEqual([
      { x: 0, y: 11 },
      { x: 5, y: 5 },
      { x: 360, y: 0 },
    ]);
    expect(definition.nodes[0]?.ui).toBeUndefined();
  });

  it('leaves nodes without known slots unchanged and returns same definition if no assignment needed', () => {
    const definition = definitionOf({
      nodes: [agent('a', { ui: { x: 1, y: 2 } }), agent('new')],
    });

    expect(pinNodes(definition, { a: { x: 9, y: 9 } })).toBe(definition);
  });

  it('assigns visible slot to start block in ui.start even if no slot exists and keeps the value', () => {
    const definition = definitionOf({
      nodes: [agent('a', { ui: { x: 0, y: 0 } })],
    });
    const shown = {
      a: { x: 0, y: 0 },
      [START_BLOCK_ID]: { x: -360.4, y: 0 },
    };

    const pinned = pinNodes(definition, shown);

    expect(pinned.ui).toEqual({
      icon: { name: 'workflow', color: 'grey' },
      start: { x: -360, y: 0 },
    });
    expect(pinned.nodes).toBe(definition.nodes);
    expect(
      pinNodes(pinned, { ...shown, [START_BLOCK_ID]: { x: 9, y: 9 } }),
    ).toBe(pinned);
  });
});

describe('arrangeNodes', () => {
  it('assigns received slot as integer to all nodes regardless of slot presence', () => {
    const definition = definitionOf({
      nodes: [agent('a', { ui: { x: 500, y: 500 } }), agent('b')],
    });

    expect(
      arrangeNodes(definition, {
        a: { x: 0, y: 0 },
        b: { x: 360.2, y: 0 },
      }).nodes.map((node) => node.ui),
    ).toEqual([
      { x: 0, y: 0 },
      { x: 360, y: 0 },
    ]);
  });

  it('returns same definition when all nodes already have assigned slots', () => {
    const definition = definitionOf({
      nodes: [agent('a', { ui: { x: 0, y: 0 } })],
    });

    expect(arrangeNodes(definition, { a: { x: 0, y: 0 } })).toBe(definition);
  });

  it("reassigns start block's position to ui.start", () => {
    const definition = {
      ...definitionOf({ nodes: [agent('a', { ui: { x: 0, y: 0 } })] }),
      ui: {
        icon: { name: 'workflow', color: 'grey' },
        start: { x: 500, y: 500 },
      },
    };

    const arranged = arrangeNodes(definition, {
      a: { x: 0, y: 0 },
      [START_BLOCK_ID]: { x: -360, y: 0 },
    });

    expect(arranged.ui).toEqual({
      icon: { name: 'workflow', color: 'grey' },
      start: { x: -360, y: 0 },
    });
    expect(
      arrangeNodes(arranged, {
        a: { x: 0, y: 0 },
        [START_BLOCK_ID]: { x: -360, y: 0 },
      }),
    ).toBe(arranged);
  });
});

describe('changesLayout', () => {
  const before = definitionOf({
    nodes: [agent('a'), agent('b')],
    edges: edges('a>b'),
  });

  it('changes automatic layout when nodes are added or removed, connections or start node changed', () => {
    expect(
      changesLayout(before, {
        ...before,
        nodes: [...before.nodes, agent('c')],
      }),
    ).toBe(true);
    expect(
      changesLayout(before, { ...before, nodes: before.nodes.slice(0, 1) }),
    ).toBe(true);
    expect(changesLayout(before, { ...before, edges: [] })).toBe(true);
    expect(changesLayout(before, { ...before, start: 'b' })).toBe(true);
  });

  it('keeps layout unchanged when only name, prompt, or trigger is modified', () => {
    expect(
      changesLayout(before, {
        ...before,
        name: 'New name',
        nodes: [agent('a', { prompt: 'Review' }), before.nodes[1]!],
      }),
    ).toBe(false);
  });
});

describe('placeAfter', () => {
  const source: Rect = { x: 100, y: 200, width: NODE_WIDTH, height: 120 };
  const size = { width: NODE_WIDTH, height: 150 };
  const right = 100 + NODE_WIDTH + COLUMN_GAP;

  it('aligns nodes after normal output to one unit right and to top edge', () => {
    expect(placeAfter({ source, size, others: [] })).toEqual({
      x: right,
      y: 200,
    });
  });

  it('places the true branch above the center of the condition node and the false branch below', () => {
    const middle = 200 + 120 / 2;

    expect(placeAfter({ source, when: true, size, others: [] })).toEqual({
      x: right,
      y: middle - ROW_GAP / 2 - 150,
    });
    expect(placeAfter({ source, when: false, size, others: [] })).toEqual({
      x: right,
      y: middle + ROW_GAP / 2,
    });
  });

  it('if a node exists at that position, pushes it down until no overlap occurs', () => {
    const others: Rect[] = [
      { x: right + 40, y: 220, width: NODE_WIDTH, height: 100 },
      { x: right, y: 220 + 100 + ROW_GAP + 10, width: NODE_WIDTH, height: 80 },
    ];

    expect(placeAfter({ source, size, others })).toEqual({
      x: right,
      y: 220 + 100 + ROW_GAP + 10 + 80 + ROW_GAP,
    });
  });
});

describe('freeSpot', () => {
  it('avoids nodes that would overlap horizontally', () => {
    expect(
      freeSpot({ x: 0, y: 0, width: 100, height: 100 }, [
        { x: 100, y: 0, width: 100, height: 100 },
      ]),
    ).toEqual({ x: 0, y: 0 });
  });

  it('considers overlap if nodes are closer than the internal gap', () => {
    expect(
      freeSpot({ x: 0, y: 0, width: 100, height: 100 }, [
        { x: 0, y: 100 + ROW_GAP - 1, width: 100, height: 50 },
      ]),
    ).toEqual({ x: 0, y: 100 + ROW_GAP - 1 + 50 + ROW_GAP });
  });
});

describe('panToShow', () => {
  const view = { width: 800, height: 600 };

  it("does not move a node if it's outside the screen", () => {
    expect(
      panToShow({ x: 0, y: 0, zoom: 1 }, view, {
        x: 100,
        y: 100,
        width: 280,
        height: 150,
      }),
    ).toBeNull();
  });

  it('keeps the same scale for nodes outside the screen and moves them with padding', () => {
    expect(
      panToShow(
        { x: 0, y: 0, zoom: 1 },
        view,
        { x: 700, y: 500, width: 280, height: 150 },
        40,
      ),
    ).toEqual({ x: 800 - 40 - 980, y: 600 - 40 - 650, zoom: 1 });
    expect(
      panToShow(
        { x: 0, y: 0, zoom: 0.5 },
        view,
        { x: -400, y: 100, width: 280, height: 150 },
        40,
      ),
    ).toEqual({ x: 40 + 200, y: 0, zoom: 0.5 });
  });

  it('aligns the top-left corner of nodes larger than the screen to the top-left', () => {
    expect(
      panToShow(
        { x: 0, y: 0, zoom: 2 },
        view,
        { x: 100, y: 100, width: 500, height: 400 },
        40,
      ),
    ).toEqual({ x: 40 - 200, y: 40 - 200, zoom: 2 });
  });
});
