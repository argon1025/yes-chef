import { describe, expect, it } from 'vitest';
import {
  nodeById,
  WorkflowGraph,
  type NodeDefinition,
  type WorkflowDefinition,
} from '@yes-chef/workflow';

/**
 * Defines a connection list. Creates an agent node for each ID from the connection, and creates a condition node
 * for each ID in conditions.
 */
function flow(
  start: string,
  edges: [from: string, to: string, when?: boolean][],
  conditions: string[] = [],
): WorkflowDefinition {
  const ids = new Set([start, ...edges.flatMap(([from, to]) => [from, to])]);
  const nodes = [...ids].map((id): NodeDefinition =>
    conditions.includes(id)
      ? {
          id,
          type: 'switch',
          name: id,
          left: 'input',
          cases: [{ id: 'match', op: 'eq', value: 1 }],
        }
      : {
          id,
          type: 'agent',
          name: id,
          agent: 'claude',
          model: 'sonnet',
          prompt: '',
        },
  );
  return {
    version: 1,
    ui: { icon: { name: 'workflow', color: 'grey' } },
    name: 'test',
    triggers: [],
    start,
    nodes,
    edges: edges.map(([from, to, when]) =>
      when === undefined
        ? { from, to }
        : { from, to, when: when ? 'match' : 'default' },
    ),
  };
}

/**
 * n1 → n2 (condition) ─ true → n3 ─┬→ n4 └ false ───┘
 */
const diamond = flow(
  'n1',
  [
    ['n1', 'n2'],
    ['n2', 'n3', true],
    ['n2', 'n4', false],
    ['n3', 'n4'],
  ],
  ['n2'],
);

describe('nodeById', () => {
  it('returns node with matching id', () => {
    expect(nodeById(diamond, 'n2')).toMatchObject({
      id: 'n2',
      type: 'switch',
    });
  });

  it('returns undefined for non-existent id', () => {
    expect(nodeById(diamond, 'n9')).toBeUndefined();
  });
});

describe('nodeLabel', () => {
  const named = (): WorkflowDefinition => {
    const definition = flow('n1', [['n1', 'n2']]);
    definition.nodes[0]!.name = 'Code review';
    definition.nodes[1]!.name = '  ';
    return definition;
  };

  it('returns node name', () => {
    expect(new WorkflowGraph(named()).label('n1')).toBe('Code review');
  });

  it('returns id when node name is empty or missing', () => {
    expect(new WorkflowGraph(named()).label('n2')).toBe('n2');
    expect(new WorkflowGraph(named()).label('n9')).toBe('n9');
  });
});

describe('outgoing', () => {
  it('returns outgoing connections from the node', () => {
    expect(new WorkflowGraph(diamond).outgoing('n2')).toEqual([
      { from: 'n2', to: 'n3', when: 'match' },
      { from: 'n2', to: 'n4', when: 'default' },
    ]);
  });

  it('returns empty array when no outgoing connections', () => {
    expect(new WorkflowGraph(diamond).outgoing('n4')).toEqual([]);
  });
});

describe('nextNodeId', () => {
  it('returns the end of the only connection when not a condition node', () => {
    expect(new WorkflowGraph(diamond).route('n1')?.to).toBe('n2');
  });

  it('returns undefined if condition node and judgment and when are the same connection', () => {
    expect(new WorkflowGraph(diamond).route('n2', 'match')?.to).toBe('n3');
    expect(new WorkflowGraph(diamond).route('n2', 'default')?.to).toBe('n4');
  });

  it('returns undefined if no outgoing connection', () => {
    expect(new WorkflowGraph(diamond).route('n4')?.to).toBeUndefined();
  });

  it('returns undefined if no connection to the branch in condition node', () => {
    const oneBranch = flow(
      'a',
      [
        ['a', 'b'],
        ['b', 'c', true],
      ],
      ['b'],
    );

    expect(
      new WorkflowGraph(oneBranch).route('b', 'default')?.to,
    ).toBeUndefined();
  });

  it('returns undefined if condition node and judgment is not passed', () => {
    expect(new WorkflowGraph(diamond).route('n2')?.to).toBeUndefined();
  });

  it('returns undefined if node does not exist', () => {
    expect(new WorkflowGraph(diamond).route('n9')?.to).toBeUndefined();
  });
});

/** Returns to the start: a → b → c → a */
const loop = flow('a', [
  ['a', 'b'],
  ['b', 'c'],
  ['c', 'a'],
]);

describe('hasCycle', () => {
  it('keeps false if no cyclic connection', () => {
    expect(new WorkflowGraph(diamond).hasCycle()).toBe(false);
  });

  it('keeps true if cyclic connection exists', () => {
    expect(new WorkflowGraph(loop).hasCycle()).toBe(true);
  });

  it('keeps true if connection leads back to itself', () => {
    expect(new WorkflowGraph(flow('a', [['a', 'a']])).hasCycle()).toBe(true);
  });

  it('finds cyclic connection not reachable from start node', () => {
    const island = flow('a', [
      ['a', 'b'],
      ['x', 'y'],
      ['y', 'x'],
    ]);

    expect(new WorkflowGraph(island).hasCycle()).toBe(true);
  });

  it('keeps false if no connection exists', () => {
    expect(new WorkflowGraph(flow('a', [])).hasCycle()).toBe(false);
  });
});

describe('reachable', () => {
  it('returns the start node and the node it reaches', () => {
    expect(new WorkflowGraph(diamond).reachable).toEqual(
      new Set(['n1', 'n2', 'n3', 'n4']),
    );
  });

  it('skips the node not reachable from the start node', () => {
    const island = flow('a', [
      ['a', 'b'],
      ['x', 'b'],
    ]);

    expect(new WorkflowGraph(island).reachable).toEqual(new Set(['a', 'b']));
  });

  it('terminates even if a cycle exists', () => {
    expect(new WorkflowGraph(loop).reachable).toEqual(new Set(['a', 'b', 'c']));
  });
});

function ancestors(definition: WorkflowDefinition, to: string) {
  const graph = new WorkflowGraph(definition);
  return new Set(
    [...graph.nodes.keys()].filter(
      (from) => graph.precedence(from, to) !== 'never',
    ),
  );
}

function alwaysBefore(definition: WorkflowDefinition, to: string) {
  const graph = new WorkflowGraph(definition);
  return new Set(
    [...graph.nodes.keys()].filter(
      (from) => graph.precedence(from, to) === 'always',
    ),
  );
}

describe('ancestors', () => {
  it('returns all nodes reachable from that node', () => {
    expect(ancestors(diamond, 'n4')).toEqual(new Set(['n1', 'n2', 'n3']));
    expect(ancestors(diamond, 'n3')).toEqual(new Set(['n1', 'n2']));
  });

  it('is empty if no incoming connections', () => {
    expect(ancestors(diamond, 'n1')).toEqual(new Set());
  });

  it('includes the node not reachable from start if a connection exists', () => {
    const island = flow('a', [
      ['a', 'b'],
      ['x', 'b'],
    ]);

    expect(ancestors(island, 'b')).toEqual(new Set(['a', 'x']));
  });

  it('the node in a cycle reaches itself', () => {
    expect(ancestors(loop, 'a')).toEqual(new Set(['a', 'b', 'c']));
  });
});

describe('alwaysBefore', () => {
  it('skips nodes only in one branch when branches split and reconnect', () => {
    expect(alwaysBefore(diamond, 'n4')).toEqual(new Set(['n1', 'n2']));
  });

  it('nodes in a branch traverse all nodes before the split', () => {
    expect(alwaysBefore(diamond, 'n3')).toEqual(new Set(['n1', 'n2']));
  });

  it('is empty for the start node', () => {
    expect(alwaysBefore(diamond, 'n1')).toEqual(new Set());
  });

  it('returns empty set for nodes not reachable from start node', () => {
    const island = flow('a', [
      ['a', 'b'],
      ['x', 'y'],
    ]);

    expect(alwaysBefore(island, 'y')).toEqual(new Set());
  });

  it('excludes predecessors that cannot be reached from the start node', () => {
    const island = flow('a', [
      ['a', 'b'],
      ['x', 'b'],
    ]);

    expect(alwaysBefore(island, 'b')).toEqual(new Set(['a']));
  });

  it('returns only nodes present in all paths even with long branches', () => {
    // a → c (condition) ─ true → d → e ─┬→ g → h └ false → f ─┘
    const long = flow(
      'a',
      [
        ['a', 'c'],
        ['c', 'd', true],
        ['d', 'e'],
        ['e', 'g'],
        ['c', 'f', false],
        ['f', 'g'],
        ['g', 'h'],
      ],
      ['c'],
    );

    expect(alwaysBefore(long, 'h')).toEqual(new Set(['a', 'c', 'g']));
    expect(alwaysBefore(long, 'e')).toEqual(new Set(['a', 'c', 'd']));
  });

  it('completes despite cycles', () => {
    expect(alwaysBefore(loop, 'c')).toEqual(new Set(['a', 'b']));
    expect(alwaysBefore(loop, 'a')).toEqual(new Set());
  });
});

it('counts remaining nodes regardless of workflow depth', () => {
  const edges = Array.from({ length: 19999 }, (_, i): [string, string] => [
    String(i),
    String(i + 1),
  ]);
  const graph = new WorkflowGraph(flow('0', edges));
  expect(graph.remaining('0', false)).toBe(20000);
  expect(graph.remaining('0', true)).toBe(19999);
});
