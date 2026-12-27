import { fileSchema } from '@yes-chef/workflow';
import { createT } from '../../i18n';
import { describe, expect, it } from 'vitest';
import { agent, definitionOf } from '../../graph/fixtures';
import { COLUMN_GAP, NODE_WIDTH } from '../../graph/layout';
import { addNode } from '../../graph/place';
import {
  newDefinition,
  newNode,
  newSource,
  newNodeId,
  newTrigger,
  newTriggerId,
  nextId,
  omitUndefined,
  editTrigger,
  replaceNode,
  setTriggerListed,
  setTriggerOn,
  sourceKind,
} from './ops';

/** Characters allowed for node, trigger, and workflow IDs (core `ID_PATTERN`). */
const ID_RULE = /^[A-Za-z0-9_-]+$/;

describe('newDefinition', () => {
  it('starts a new workflow directly with one trigger and no node, with a randomly generated trigger id', () => {
    expect(newDefinition(() => char(0))).toEqual({
      version: 1,
      ui: { icon: { name: 'workflow', color: 'grey' } },
      name: '',
      triggers: [{ id: 'trigger_aaaaaaaa', on: 'manual' }],
      start: '',
      nodes: [],
      edges: [],
    });
    expect(newDefinition().triggers[0]?.id).toMatch(/^trigger_[a-z0-9]{8}$/);
  });
});

describe('nextId', () => {
  it('assigns the smallest unused number', () => {
    expect(nextId([], 'n')).toBe('n1');
    expect(nextId(['n1', 'n3', 'x'], 'n')).toBe('n2');
    expect(nextId(['t1', 't2'], 't')).toBe('t3');
  });
});

/**
 * A `random` function that cycles through predefined values in order. Restarts from the beginning once all values
 * are exhausted.
 */
function sequence(...values: number[]): () => number {
  let index = 0;
  return () => values[index++ % values.length]!;
}

/** A function that selects a single character; 'a' is at index 0, '9' is at index 35. */
const char = (index: number) => (index + 0.5) / 36;

describe('newNodeId', () => {
  it('appends eight lowercase letters and numbers after the type-defined word', () => {
    const random = sequence(char(10), char(3), char(5), char(9), char(33));

    expect(newNodeId([], 'agent', random)).toBe('agent_kdfj7kdf');
    expect(newNodeId([], 'switch', sequence(char(0)))).toBe('switch_aaaaaaaa');
    expect(newNodeId([], 'plugin', sequence(char(35)))).toBe('plugin_99999999');
  });

  it('redraws if a used id is generated', () => {
    const random = sequence(
      ...Array(8).fill(char(0)),
      ...Array(8).fill(char(1)),
    );

    expect(newNodeId(['agent_aaaaaaaa'], 'agent', random)).toBe(
      'agent_bbbbbbbb',
    );
  });

  it('returns a randomly generated ID instead of a number', () => {
    const ids = new Set(
      Array.from({ length: 50 }, () => newNodeId([], 'agent')),
    );

    expect(ids.size).toBe(50);
    for (const id of ids) expect(id).toMatch(/^agent_[a-z0-9]{8}$/);
  });

  it("keeps input that doesn't match the ID rule", () => {
    for (const type of ['agent', 'switch', 'plugin'] as const) {
      const id = newNodeId([], type);
      expect(id).toMatch(ID_RULE);
      expect(id).not.toBe('input');
    }
  });

  it('stops when any duplicate is found and returns a unique ID', () => {
    const id = newNodeId(['agent_aaaaaaaa'], 'agent', sequence(char(0)));

    expect(id).not.toBe('agent_aaaaaaaa');
    expect(id).toMatch(ID_RULE);
  });
});

describe('newTriggerId', () => {
  it('appends 8 lowercase letters and digits after trigger_ and retries if a used ID is generated', () => {
    const random = sequence(
      ...Array(8).fill(char(0)),
      ...Array(8).fill(char(35)),
    );

    expect(newTriggerId(['trigger_aaaaaaaa'], random)).toBe('trigger_99999999');
    expect(newTriggerId(['t1'])).toMatch(/^trigger_[a-z0-9]{8}$/);
  });
});

describe('newNode', () => {
  it('does not automatically select agent or model when creating a node', () => {
    const t = createT('ko');
    const base = newDefinition();
    expect(newNode({ type: 'agent' }, base, t)).toEqual({
      id: expect.stringMatching(/^agent_[a-z0-9]{8}$/),
      type: 'agent',
      name: '에이전트 1',
      agent: '',
      model: '',
      prompt: '',
    });
    expect(
      newNode(
        { type: 'plugin', title: '메시지 전송', use: 'telegram/send-message' },
        base,
        t,
      ),
    ).toEqual({
      id: expect.stringMatching(/^plugin_[a-z0-9]{8}$/),
      type: 'plugin',
      name: '메시지 전송',
      use: 'telegram/send-message',
    });
    expect(newNode({ type: 'switch' }, base, t)).toEqual({
      id: expect.stringMatching(/^switch_[a-z0-9]{8}$/),
      type: 'switch',
      name: '분기 1',
      left: 'input',
      cases: [{ id: 'case1', value: '' }],
    });
  });
});

describe('addNode', () => {
  it('sets the first node as the initial node when no nodes exist', () => {
    const next = addNode(newDefinition(), agent('n1'));

    expect(next.start).toBe('n1');
    expect(next.nodes).toEqual([agent('n1')]);
  });

  it('keeps the first node as is and does not assign a position if no node has a position', () => {
    const next = addNode(definitionOf({ nodes: [agent('a')] }), agent('b'));

    expect(next.start).toBe('a');
    expect(next.nodes[1]).toEqual(agent('b'));
  });

  it('does not set a new node as the first node even if a node exists (starts from start block)', () => {
    const next = addNode(
      definitionOf({ start: '', nodes: [agent('a')] }),
      agent('b'),
    );

    expect(next.start).toBe('');
  });

  it('places the node to the right of the start block if only the start block has a position', () => {
    const next = addNode(
      {
        ...newDefinition(),
        ui: {
          icon: { name: 'workflow', color: 'grey' },
          start: { x: -300, y: 20 },
        },
      },
      agent('a'),
    );

    expect(next.nodes[0]?.ui).toEqual({
      x: -300 + NODE_WIDTH + COLUMN_GAP,
      y: 20,
    });
  });

  it('places node at the right of the rightmost node if a node is present', () => {
    const next = addNode(
      definitionOf({
        nodes: [
          agent('a', { ui: { x: 0, y: 40 } }),
          agent('b', { ui: { x: 300, y: 120 } }),
        ],
      }),
      agent('c'),
    );

    expect(next.nodes[2]?.ui).toEqual({
      x: 300 + NODE_WIDTH + COLUMN_GAP,
      y: 120,
    });
  });
});

describe('replaceNode', () => {
  it('replaces a node with the same ID while keeping others unchanged', () => {
    const before = definitionOf({ nodes: [agent('a'), agent('b')] });
    const next = replaceNode(before, agent('b', { prompt: 'Review it' }));

    expect(next.nodes).toEqual([
      agent('a'),
      agent('b', { prompt: 'Review it' }),
    ]);
    expect(next.nodes[0]).toBe(before.nodes[0]);
  });
});

describe('triggers', () => {
  it('creates default shape based on start method if a list exists', () => {
    expect(newTrigger('manual', 't2')).toEqual({ id: 't2', on: 'manual' });
    expect(newTrigger('list', 't2')).toEqual({
      id: 't2',
      on: 'list',
      from: { values: [] },
    });
    expect(newTrigger('cli', 't2')).toEqual({ id: 't2', on: 'cli' });
    expect(newTrigger('cron', 't2')).toEqual({
      id: 't2',
      on: 'cron',
      cron: '0 9 * * 1-5',
    });
  });

  it('changes and removes trigger', () => {
    const before = definitionOf({
      triggers: [
        { id: 't1', on: 'manual' },
        { id: 't2', on: 'cli' },
      ],
    });

    expect(
      editTrigger(before, 1, { id: 't2', on: 'cli', name: 'Terminal' })
        .triggers,
    ).toEqual([
      { id: 't1', on: 'manual' },
      { id: 't2', on: 'cli', name: 'Terminal' },
    ]);
    expect(editTrigger(before, 0).triggers).toEqual([{ id: 't2', on: 'cli' }]);
  });
});

describe('setTriggerOn', () => {
  const listed = {
    id: 't1',
    name: '새 메시지',
    on: 'cron' as const,
    cron: '*/5 * * * *',
    from: { use: 'telegram/new-messages', profile: 'p-1' },
    each: 'all' as const,
    inputs: { pr: 'item.url' },
  };

  it('keeps connection to list if list exists, removes cron-only items', () => {
    expect(setTriggerOn(listed, 'manual')).toEqual({
      id: 't1',
      name: '새 메시지',
      on: 'manual',
    });
    expect(setTriggerOn(listed, 'list')).toEqual({
      id: 't1',
      name: '새 메시지',
      on: 'list',
      from: { use: 'telegram/new-messages', profile: 'p-1' },
      inputs: { pr: 'item.url' },
    });
  });

  it('populates cron expression if switching to cron, keeps original expression unchanged', () => {
    expect(setTriggerOn({ id: 't1', on: 'manual' }, 'cron')).toEqual({
      id: 't1',
      on: 'cron',
      cron: '0 9 * * 1-5',
    });
    expect(setTriggerOn(listed, 'cron')).toEqual(listed);
  });

  it('calls CLI only for start method', () => {
    expect(setTriggerOn(listed, 'cli')).toEqual({
      id: 't1',
      name: '새 메시지',
      on: 'cli',
    });
  });

  it('keeps fixed value input only for cron if no list exists', () => {
    const fixed = {
      id: 't1',
      on: 'cron' as const,
      cron: '0 9 * * *',
      input: { value: 'PRs today' },
    };

    expect(setTriggerOn(fixed, 'manual')).toEqual({ id: 't1', on: 'manual' });
    expect(setTriggerOn({ ...fixed, on: 'manual' }, 'cron')).toEqual(fixed);
  });
});

describe('setTriggerListed', () => {
  it('starts with empty fixed list and removes fixed value input', () => {
    expect(
      setTriggerListed(
        { id: 't1', on: 'cron', cron: '0 9 * * *', input: { value: 'x' } },
        true,
      ),
    ).toEqual({
      id: 't1',
      on: 'cron',
      cron: '0 9 * * *',
      from: { values: [] },
    });
  });

  it('returns list without task, selects item, excludes connection', () => {
    expect(
      setTriggerListed(
        {
          id: 't1',
          name: '목록',
          on: 'cron',
          cron: '0 9 * * *',
          from: { values: ['a'] },
          each: 'all',
          input: 'item',
        },
        false,
      ),
    ).toEqual({ id: 't1', name: '목록', on: 'cron', cron: '0 9 * * *' });
  });
});

describe('returns source from list', () => {
  it('returns source type', () => {
    expect(sourceKind({ values: [] })).toBe('values');
    expect(sourceKind({ use: 'jira/my-issues' })).toBe('use');
    expect(
      sourceKind({ agent: { agent: 'claude', model: 'sonnet', prompt: '' } }),
    ).toBe('agent');
  });

  it('creates new source per type', () => {
    expect(newSource('values')).toEqual({ values: [] });
    expect(newSource('use', 'jira/my-issues')).toEqual({
      use: 'jira/my-issues',
    });
    expect(newSource('agent')).toEqual({
      agent: { agent: '', model: '', prompt: '' },
    });
  });
});

describe('omitUndefined', () => {
  it('removes item with undefined value', () => {
    expect(omitUndefined({ a: 1, b: undefined, c: null })).toEqual({
      a: 1,
      c: null,
    });
    expect('b' in omitUndefined({ a: 1, b: undefined })).toBe(false);
  });
});

it('keeps switch connections on value changes and removes only the deleted case connection', () => {
  const route = {
    id: 'route',
    name: 'Review',
    type: 'switch' as const,
    left: 'input',
    cases: [
      { id: 'one', value: 'yes' },
      { id: 'two', value: 'no' },
    ],
  };
  const definition = definitionOf({
    nodes: [route, agent('target')],
    edges: ['one', 'two', 'default'].map((when) => ({
      from: 'route',
      to: 'target',
      when,
    })),
  });
  const renamed = replaceNode(definition, {
    ...route,
    cases: [
      { id: 'one', value: 'maybe' },
      { id: 'two', value: 'no' },
    ],
  });
  expect(renamed.edges).toEqual(definition.edges);
  const removed = replaceNode(renamed, {
    ...route,
    cases: route.cases.slice(1),
  });
  expect(removed.edges.map((edge) => edge.when)).toEqual(['two', 'default']);
});

it('keeps the input schema independent of upstream edits', () => {
  const source = {
    ...agent('source'),
    output: { type: 'array', items: fileSchema() },
  };
  const input = {
    id: 'choose',
    name: 'Compose',
    type: 'compose' as const,
    question: 'Choose',
    output: { type: 'object', properties: { cover: fileSchema() } },
  };
  const def = definitionOf({ nodes: [source, input] });
  expect(replaceNode(def, { ...source, output: undefined }).nodes[1]).toBe(
    input,
  );
});
