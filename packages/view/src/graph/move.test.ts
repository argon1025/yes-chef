import { describe, expect, it } from 'vitest';
import { START_BLOCK_ID } from '../workflow';
import { agent, definitionOf } from './fixtures';
import { moveNodes } from './place';

describe('moveNodes', () => {
  it('sets the position of moved node as an integer', () => {
    const definition = definitionOf({
      nodes: [agent('a', { ui: { x: 0, y: 0 } })],
    });

    expect(
      moveNodes(definition, { a: { x: 10.4, y: 20.6 } }, {}).nodes[0]?.ui,
    ).toEqual({ x: 10, y: 21 });
  });

  it('includes the current visible position for nodes that previously had no position to prevent automatic layout merging', () => {
    const definition = definitionOf({
      nodes: [agent('a'), agent('b', { ui: { x: 5, y: 5 } }), agent('c')],
    });

    const moved = moveNodes(
      definition,
      { a: { x: 100, y: 0 } },
      { a: { x: 0, y: 0 }, b: { x: 99, y: 99 }, c: { x: 300, y: 40 } },
    );

    expect(moved.nodes.map((node) => node.ui)).toEqual([
      { x: 100, y: 0 },
      { x: 5, y: 5 },
      { x: 300, y: 40 },
    ]);
  });

  it('sets the position of the start block as an integer in ui.start', () => {
    const definition = definitionOf({
      nodes: [agent('a', { ui: { x: 0, y: 0 } })],
    });

    const moved = moveNodes(
      definition,
      { [START_BLOCK_ID]: { x: -310.6, y: 20.2 } },
      {},
    );

    expect(moved.ui).toEqual({
      icon: { name: 'workflow', color: 'grey' },
      start: { x: -311, y: 20 },
    });
    expect(moved.nodes[0]?.ui).toEqual({ x: 0, y: 0 });
  });

  it('records the current visible position for start blocks that previously had no position and keeps the recorded position unchanged', () => {
    const definition = definitionOf({ nodes: [agent('a')] });
    const shown = { a: { x: 0, y: 0 }, [START_BLOCK_ID]: { x: -360, y: 0 } };

    expect(moveNodes(definition, { a: { x: 10, y: 0 } }, shown).ui).toEqual({
      icon: { name: 'workflow', color: 'grey' },
      start: { x: -360, y: 0 },
    });
    expect(
      moveNodes(
        {
          ...definition,
          ui: {
            icon: { name: 'workflow', color: 'grey' },
            start: { x: -1, y: -2 },
          },
        },
        { a: { x: 10, y: 0 } },
        shown,
      ).ui,
    ).toEqual({
      icon: { name: 'workflow', color: 'grey' },
      start: { x: -1, y: -2 },
    });
  });
});
