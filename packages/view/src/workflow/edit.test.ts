import { describe, expect, it } from 'vitest';
import { START_EDGE_ID, START_BLOCK_ID } from './definition';
import {
  addAfter,
  connectNodes,
  edgeIds,
  removeElements,
  setLoop,
  setNext,
} from './edit';
import { agent, condition, definitionOf, edges } from '../graph/fixtures';

const chain = definitionOf({
  nodes: [agent('a'), condition('c'), agent('b')],
  edges: edges('a>c', 'c>b:match'),
});

describe('edgeIds', () => {
  it('assigns unique IDs in order of definition for each connection', () => {
    const definition = definitionOf({
      nodes: [agent('a'), condition('c')],
      edges: edges('a>c', 'c>a:match', 'a>c'),
    });

    expect(edgeIds(definition)).toEqual(['a>c', 'c>a:match', 'a>c#2']);
  });
});

describe('connectNodes', () => {
  it('does not connect to non-existent nodes', () => {
    expect(connectNodes(chain, { from: 'b', to: 'ghost' })).toEqual({
      problem: 'unknown-node',
    });
  });

  it('returns a new definition incremented by the connection, keeping the original definition unchanged', () => {
    const definition = definitionOf({ nodes: [agent('a'), agent('b')] });

    const result = connectNodes(definition, { from: 'a', to: 'b' });

    expect(result).toEqual({
      definition: { ...definition, edges: [{ from: 'a', to: 'b' }] },
    });
    expect(definition.edges).toEqual([]);
  });

  it('assigns a case ID or default for each branch from a condition node', () => {
    const added = definitionOf({
      nodes: [condition('c'), agent('x')],
    });
    expect(
      connectNodes(added, { from: 'c', to: 'x', when: 'default' }),
    ).toEqual({
      definition: {
        ...added,
        edges: [{ from: 'c', to: 'x', when: 'default' }],
      },
    });
  });

  it("a normal node's output can be used only once", () => {
    expect(connectNodes(chain, { from: 'a', to: 'b' })).toEqual({
      problem: 'output-used',
    });
  });

  it('returns a case ID or default output only once per branch', () => {
    expect(connectNodes(chain, { from: 'c', to: 'b', when: 'match' })).toEqual({
      problem: 'branch-used',
    });
  });

  it('keeps a selected branch', () => {
    expect(connectNodes(chain, { from: 'c', to: 'b' })).toEqual({
      problem: 'branch-missing',
    });
  });

  it('configures a review return without consuming the normal exit', () => {
    const def = definitionOf({
      nodes: [
        agent('a'),
        agent('b'),
        { id: 'choose', type: 'review', name: 'Review', question: 'Summary?' },
        agent('c'),
      ],
      edges: edges('a>b', 'b>choose', 'choose>c'),
    });
    expect(setLoop(def, 'choose', 'c')).toBe(def);
    expect(setLoop(def, 'b', 'a')).toBe(def);
    const loop = setLoop(def, 'choose', 'a', 'compact');
    expect(loop.edges).toEqual([
      ...def.edges,
      { from: 'choose', to: 'a', repeat: { session: 'compact' } },
    ]);
    const moved = setLoop(loop, 'choose', 'b');
    expect(moved.edges).toEqual([
      ...def.edges,
      { from: 'choose', to: 'b', repeat: { session: 'new' } },
    ]);
    expect(setLoop(moved, 'choose')).toEqual(def);
    expect(
      connectNodes(chain, { from: 'c', to: 'a', when: 'default' }),
    ).toEqual({ problem: 'cycle' });
  });

  it('keeps redirecting to the first node from start block without additional connections', () => {
    const result = connectNodes(chain, { from: START_BLOCK_ID, to: 'b' });

    expect(result).toEqual({ definition: { ...chain, start: 'b' } });
    expect(connectNodes(chain, { from: START_BLOCK_ID, to: 'a' })).toEqual({
      definition: chain,
    });
  });

  it('keeps no connections to non-existent nodes from start block', () => {
    expect(connectNodes(chain, { from: START_BLOCK_ID, to: 'gone' })).toEqual({
      problem: 'unknown-node',
    });
  });

  it('keeps no connections from any node to start block', () => {
    expect(connectNodes(chain, { from: 'b', to: START_BLOCK_ID })).toEqual({
      problem: 'unknown-node',
    });
  });

  it('keeps no a case ID or default labels on outgoing connections from regular nodes', () => {
    const definition = definitionOf({ nodes: [agent('a'), agent('b')] });

    expect(
      connectNodes(definition, { from: 'a', to: 'b', when: 'match' }),
    ).toEqual({
      definition: { ...definition, edges: [{ from: 'a', to: 'b' }] },
    });
  });
});

describe('addAfter', () => {
  it('returns new node and connects from its output to the new node', () => {
    const definition = definitionOf({ nodes: [agent('a')] });
    const added = agent('agent_x', { ui: { x: 360, y: 0 } });

    expect(addAfter(definition, added, { from: 'a' })).toEqual({
      definition: {
        ...definition,
        nodes: [agent('a'), added],
        edges: [{ from: 'a', to: 'agent_x' }],
      },
    });
  });

  it('returns a case ID or default when transitioning from condition node branch', () => {
    const result = addAfter(chain, agent('x'), { from: 'c', when: 'default' });

    expect('definition' in result && result.definition.edges).toEqual([
      ...chain.edges,
      { from: 'c', to: 'x', when: 'default' },
    ]);
  });

  it('keeps no additional connections if output already exists', () => {
    expect(addAfter(chain, agent('x'), { from: 'a' })).toEqual({
      problem: 'output-used',
    });
    expect(addAfter(chain, agent('x'), { from: 'c', when: 'match' })).toEqual({
      problem: 'branch-used',
    });
  });

  it('adds a node to the start block via the plus sign and makes it the first node', () => {
    const definition = definitionOf({ start: '', nodes: [agent('a')] });

    expect(addAfter(definition, agent('x'), { from: START_BLOCK_ID })).toEqual({
      definition: {
        ...definition,
        start: 'x',
        nodes: [agent('a'), agent('x')],
      },
    });
  });

  it('does not add a node with an existing ID', () => {
    expect(addAfter(chain, agent('b'), { from: 'c', when: 'default' })).toEqual(
      {
        problem: 'unknown-node',
      },
    );
  });
});

describe('setNext', () => {
  it('redirects the output connection', () => {
    const definition = definitionOf({
      nodes: [agent('a'), agent('b'), agent('x')],
      edges: edges('a>b'),
    });

    expect(setNext(definition, { from: 'a', to: 'x' })).toEqual({
      definition: { ...definition, edges: [{ from: 'a', to: 'x' }] },
    });
  });

  it('removes the output connection when a destination is cleared', () => {
    expect(setNext(chain, { from: 'c', when: 'match', to: null })).toEqual({
      definition: { ...chain, edges: [{ from: 'a', to: 'c' }] },
    });
  });

  it('leaves connections from other branches untouched', () => {
    const result = setNext(chain, { from: 'c', when: 'default', to: 'b' });

    expect(result).toEqual({
      definition: {
        ...chain,
        edges: [...chain.edges, { from: 'c', to: 'b', when: 'default' }],
      },
    });
  });

  it('returns an error when a cyclic connection is formed', () => {
    expect(setNext(chain, { from: 'b', to: 'a' })).toEqual({
      problem: 'cycle',
    });
  });
});

describe('removeElements', () => {
  it('removes subsequent connections when a node is deleted', () => {
    const definition = definitionOf({
      nodes: [agent('a'), agent('b'), agent('c')],
      edges: edges('a>b', 'b>c'),
    });

    expect(removeElements(definition, { nodes: ['b'] })).toEqual({
      ...definition,
      nodes: [agent('a'), agent('c')],
      edges: [],
    });
  });

  it('clears the first node when the first node is deleted', () => {
    expect(removeElements(chain, { nodes: ['a'] })).toEqual({
      ...chain,
      start: '',
      nodes: [condition('c'), agent('b')],
      edges: edges('c>b:match'),
    });
  });

  it('clears the first node when the start block connection is removed and keeps the node connections intact', () => {
    expect(removeElements(chain, { edges: [START_EDGE_ID] })).toEqual({
      ...chain,
      start: '',
    });
  });

  it('does not delete the start block', () => {
    expect(removeElements(chain, { nodes: [START_BLOCK_ID] })).toBe(chain);
  });

  it('removes selected connection by ID', () => {
    expect(removeElements(chain, { edges: ['c>b:match'] })).toEqual({
      ...chain,
      edges: [{ from: 'a', to: 'c' }],
    });
  });

  it('returns the same definition if nothing to delete', () => {
    expect(removeElements(chain, { nodes: ['ghost'], edges: [] })).toBe(chain);
  });
});

it('uses a preceding user input as the switch source and reserves one connection per output', () => {
  const def = definitionOf({
    nodes: [
      { id: 'ask', type: 'compose', name: 'Review', question: 'Proceed?' },
      { id: 'finish', type: 'end', name: 'Finish', outcome: 'done' },
    ],
  });
  const added = addAfter(
    def,
    {
      id: 'route',
      name: 'Route',
      type: 'switch',
      left: 'input',
      cases: [{ id: 'true', value: 'Yes' }],
    },
    { from: 'ask' },
  );
  if (!('definition' in added)) throw new Error(added.problem);
  expect(added.definition.nodes.at(-1)).toMatchObject({ left: 'ask' });
  const edge = { from: 'route', to: 'finish' };
  expect(connectNodes(added.definition, { ...edge, when: 'match' })).toEqual({
    problem: 'branch-missing',
  });
  const linked = connectNodes(added.definition, { ...edge, when: 'true' });
  if (!('definition' in linked)) throw new Error(linked.problem);
  expect(connectNodes(linked.definition, { ...edge, when: 'true' })).toEqual({
    problem: 'branch-used',
  });
  expect(
    connectNodes(linked.definition, { ...edge, when: 'default' }),
  ).toHaveProperty('definition');
  expect(
    connectNodes(linked.definition, { from: 'finish', to: 'ask' }),
  ).toHaveProperty('problem');
});
