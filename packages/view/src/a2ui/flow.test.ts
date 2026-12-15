import { describe, expect, it } from 'vitest';
import {
  COLUMN_GAP,
  FOLLOW_ZOOM,
  ROW_GAP,
  edgeKey,
  focusNodes,
  layoutFlow,
  moveStep,
  stepAt,
  type StepState,
} from './flow';

const NODES = [
  { id: 'api', label: 'Order API' },
  { id: 'queue', label: 'Queue' },
  { id: 'worker', label: 'Order worker' },
];

/** The actual agent's drawn flow: if the inventory deduction fails, it retries. */
const RETRY_NODES = [
  { id: 'api', label: 'Order API' },
  { id: 'save', label: 'Save order' },
  { id: 'publish', label: 'Publish to queue' },
  { id: 'worker', label: 'Order worker' },
  { id: 'stock', label: 'Deduct stock' },
  { id: 'done', label: 'Done' },
  { id: 'retry', label: 'Retry' },
];
const RETRY_EDGES = [
  { from: 'api', to: 'save' },
  { from: 'save', to: 'publish' },
  { from: 'publish', to: 'worker' },
  { from: 'worker', to: 'stock' },
  { from: 'stock', to: 'done' },
  { from: 'stock', to: 'retry' },
  { from: 'retry', to: 'stock' },
];

describe('flowNodes', () => {
  it('keeps only the first node with the same ID', () => {
    expect(
      layoutFlow([...NODES, { id: 'api', label: 'Another API' }], []).known.map(
        (n) => n.label,
      ),
    ).toEqual(['Order API', 'Queue', 'Order worker']);
  });
});

describe('flowEdges', () => {
  it('removes connections pointing to nonexistent nodes and overlapping ones', () => {
    expect(
      layoutFlow(NODES, [
        { from: 'api', to: 'queue' },
        { from: 'api', to: 'nowhere' },
        { from: 'ghost', to: 'queue' },
        { from: 'api', to: 'queue' },
      ]).links,
    ).toEqual([{ from: 'api', to: 'queue' }]);
  });
});

describe('layoutFlow', () => {
  it('places nodes in a row based on the longest path from front to back, left to right', () => {
    const { placed: at } = layoutFlow(NODES, [
      { from: 'api', to: 'queue' },
      { from: 'queue', to: 'worker' },
      { from: 'api', to: 'worker' },
    ]);

    expect(at.get('api')).toEqual({ x: 0, y: 0 });
    expect(at.get('queue')).toEqual({ x: COLUMN_GAP, y: 0 });
    expect(at.get('worker')).toEqual({ x: COLUMN_GAP * 2, y: 0 });
  });

  it('aligns nodes in the same column to the center, vertically spaced', () => {
    const { placed: at } = layoutFlow(NODES, [
      { from: 'api', to: 'queue' },
      { from: 'api', to: 'worker' },
    ]);

    expect(at.get('queue')).toEqual({ x: COLUMN_GAP, y: -ROW_GAP / 2 });
    expect(at.get('worker')).toEqual({ x: COLUMN_GAP, y: ROW_GAP / 2 });
  });

  it('assigns a position to all nodes even with circular connections', () => {
    const { placed: at } = layoutFlow(NODES, [
      { from: 'api', to: 'queue' },
      { from: 'queue', to: 'worker' },
      { from: 'worker', to: 'api' },
      { from: 'queue', to: 'queue' },
    ]);

    expect([...at.keys()]).toEqual(['api', 'queue', 'worker']);
    for (const { x } of at.values()) {
      expect(x).toBeLessThan(COLUMN_GAP * NODES.length);
    }
  });

  it('does not assign a column for circular connections (retry loop)', () => {
    const { placed: at } = layoutFlow(RETRY_NODES, RETRY_EDGES);
    const column = (id: string) => at.get(id)!.x / COLUMN_GAP;

    expect(RETRY_NODES.map((node) => [node.label, column(node.id)])).toEqual([
      ['Order API', 0],
      ['Save order', 1],
      ['Publish to queue', 2],
      ['Order worker', 3],
      ['Deduct stock', 4],
      ['Done', 5],
      ['Retry', 5],
    ]);
  });

  it('places nodes starting from the first if no node has incoming connections', () => {
    const { placed: at } = layoutFlow(NODES, [
      { from: 'api', to: 'queue' },
      { from: 'queue', to: 'worker' },
      { from: 'worker', to: 'api' },
    ]);

    expect(NODES.map((node) => at.get(node.id)!.x / COLUMN_GAP)).toEqual([
      0, 1, 2,
    ]);
  });
});

describe('backEdges', () => {
  it('selects only connections that loop back to the previous node', () => {
    expect([...layoutFlow(RETRY_NODES, RETRY_EDGES).back].map(edgeKey)).toEqual(
      [edgeKey({ from: 'retry', to: 'stock' })],
    );
  });

  it('returns a circular connection when self-connected', () => {
    expect(
      [...layoutFlow(NODES, [{ from: 'queue', to: 'queue' }]).back].map(
        edgeKey,
      ),
    ).toEqual([edgeKey({ from: 'queue', to: 'queue' })]);
  });
});

describe('focusNodes', () => {
  const { placed } = layoutFlow(RETRY_NODES, RETRY_EDGES);
  const roomy = { width: 900, height: 300 };

  it('keeps the current node and directly connected node together if space exists', () => {
    expect(
      focusNodes('stock', RETRY_EDGES, placed, roomy, FOLLOW_ZOOM),
    ).toEqual(['stock', 'worker', 'done', 'retry']);
  });

  it('keeps only the current node if no space exists for the connected node', () => {
    expect(
      focusNodes(
        'stock',
        RETRY_EDGES,
        placed,
        { width: 300, height: 300 },
        FOLLOW_ZOOM,
      ),
    ).toEqual(['stock']);
  });

  it('keeps nothing if the current node does not exist', () => {
    expect(focusNodes(null, RETRY_EDGES, placed, roomy, FOLLOW_ZOOM)).toEqual(
      [],
    );
  });
});

describe('stepAt', () => {
  const steps = [
    { at: 'api', note: 'Save order' },
    { at: 'nowhere', note: 'Missing node' },
  ];
  const ids = new Set(['api', 'queue']);

  it('returns the node and explanation pointed by the step', () => {
    expect(stepAt(steps, 0, ids)).toEqual({ at: 'api', note: 'Save order' });
  });

  it('returns only the explanation without emphasis when pointing to a non-existent node', () => {
    expect(stepAt(steps, 1, ids)).toEqual({ at: null, note: 'Missing node' });
  });

  it('treats out-of-range numbers as the nearest step', () => {
    expect(stepAt(steps, 9, ids).note).toBe('Missing node');
    expect(stepAt([], 0, ids)).toEqual({ at: null, note: '' });
  });
});

describe('moveStep', () => {
  const at = (index: number, playing = false): StepState => ({
    index,
    playing,
  });

  it('keeps playback starting and stopping at the first and last positions, then halts', () => {
    expect(moveStep(at(0, true), 'next', 3)).toEqual(at(1));
    expect(moveStep(at(2), 'next', 3)).toEqual(at(2));
    expect(moveStep(at(1, true), 'prev', 3)).toEqual(at(0));
    expect(moveStep(at(0), 'prev', 3)).toEqual(at(0));
  });

  it('keeps playback advancing one step at a time, halting at the last step', () => {
    let state = moveStep(at(0), 'toggle', 3);
    expect(state).toEqual(at(0, true));

    state = moveStep(state, 'tick', 3);
    expect(state).toEqual(at(1, true));

    state = moveStep(state, 'tick', 3);
    expect(state).toEqual(at(2, false));

    expect(moveStep(state, 'tick', 3)).toBe(state);
  });

  it('keeps playback halting at that position when pressed during playback', () => {
    expect(moveStep(at(1, true), 'toggle', 3)).toEqual(at(1));
  });

  it('plays from the beginning when replay is clicked on the last step', () => {
    expect(moveStep(at(2), 'toggle', 3)).toEqual(at(0, true));
  });

  it('does not play when only one step exists', () => {
    expect(moveStep(at(0), 'toggle', 1)).toEqual(at(0));
  });
});

it('does not combine different circular connections with arrow and newline IDs', () => {
  const nodes = ['a', 'b->c', 'a->b', 'c', 'a\nb', 'b\nc'].map((id) => ({
    id,
    label: id,
  }));
  const edges = [
    { from: 'a', to: 'b->c' },
    { from: 'a->b', to: 'c' },
    { from: 'a\nb', to: 'c' },
    { from: 'a', to: 'b\nc' },
  ];
  const { links } = layoutFlow(nodes, edges);
  expect(links).toEqual(edges);
  expect(new Set(links.map(edgeKey)).size).toBe(4);
});
