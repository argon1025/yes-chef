import { describe, expect, it } from 'vitest';
import {
  type AgentNode,
  type SwitchNode,
  type NodeDefinition,
  type PluginNode,
  type WorkflowDefinition,
  BUILTIN_REFS,
} from '@yes-chef/workflow';
import type { Issue, ValidateContext } from './types.js';
import { validateWorkflow } from './validate.js';

const context: ValidateContext = {
  agents: ['claude', 'codex'],
  pluginNodes: [
    {
      use: 'telegram/send-message',
      profile: 'bot',
      input: {
        type: 'object',
        properties: { chatId: { type: 'string' }, text: { type: 'string' } },
        required: ['text'],
      },
      output: { type: 'object', properties: { messageId: { type: 'number' } } },
    },
    {
      use: 'chef-core/notify',
      input: {
        type: 'object',
        properties: { title: { type: 'string' }, body: { type: 'string' } },
        required: ['title'],
      },
    },
    { use: 'jira/comment', profile: 'server', input: { type: 'object' } },
    { use: 'chef-core/beep' },
    {
      use: 'github/label',
      input: {
        type: 'object',
        properties: {
          title: { type: 'string' },
          count: { type: 'number' },
          labels: { type: 'array' },
          note: { type: ['string', 'null'] },
          any: {},
        },
      },
      output: { type: 'object', properties: { url: { type: 'string' } } },
    },
  ],
  pluginSources: [],
  profiles: [
    { id: 'profile_bot', plugin: 'telegram', type: 'bot' },
    { id: 'profile_user', plugin: 'telegram', type: 'user' },
    { id: 'profile_jira', plugin: 'jira', type: 'bot' },
    {
      id: 'profile_bot_empty',
      plugin: 'telegram',
      type: 'bot',
      problem: {
        code: 'PROFILE_SECRET_MISSING',
        message: 'Missing required secrets.',
        params: { name: 'QA', keys: ['token'] },
      },
    },
  ],
  checkCron: (expression) =>
    expression === 'invalid expression' ? 'unreadable expression' : null,
  // Tests for each type are observed by the tests in `triggers/`. Here, it only checks the passed-in test.
  checkTrigger: () => [],
};

const agent = (id: string, more: Partial<AgentNode> = {}): AgentNode => ({
  id,
  type: 'agent',
  name: id,
  agent: 'claude',
  model: 'sonnet',
  prompt: '…',
  ...more,
});

const condition = (id: string, left: string): SwitchNode => ({
  id,
  type: 'switch',
  name: id,
  left,
  cases: [{ id: 'match', op: 'eq', value: true }],
});

const plugin = (
  id: string,
  use: string,
  more: Partial<PluginNode> = {},
): PluginNode => ({ id, type: 'plugin', name: id, use, ...more });

/** Node for sending via Telegram. Example: n4, uses the `bot` plugin profile. */
const send = (id: string, inputs?: PluginNode['inputs']): PluginNode =>
  plugin(id, 'telegram/send-message', {
    profile: 'profile_bot',
    ...(inputs ? { inputs } : {}),
  });

/** Notification sending node. Does not use a plugin profile. */
const notify = (id: string, inputs: PluginNode['inputs']): PluginNode =>
  plugin(id, 'chef-core/notify', { inputs });

/**
 * n1 (review) → n2 (condition) ─ true → n3 (edit) ─┬→ n4 (report) └ false ─────────┘
 */
function example(): WorkflowDefinition {
  return {
    version: 1,
    ui: { icon: { name: 'workflow', color: 'grey' } },
    name: 'PR review',
    input: { type: 'object', properties: { pr: { type: 'string' } } },
    triggers: [
      { id: 't1', on: 'manual' },
      { id: 't2', on: 'cron', cron: '0 9 * * 1-5' },
    ],
    start: 'n1',
    nodes: [
      agent('n1', {
        agent: 'claude',
        output: {
          type: 'object',
          properties: {
            mine: { type: 'boolean' },
            summary: { type: 'string' },
          },
        },
      }),
      condition('n2', 'n1.mine'),
      agent('n3', { session: { mode: 'continue', from: 'n1', compact: true } }),
      send('n4', { text: 'n1.summary' }),
    ],
    edges: [
      { from: 'n1', to: 'n2' },
      { from: 'n2', when: 'match', to: 'n3' },
      { from: 'n2', when: 'default', to: 'n4' },
      { from: 'n3', to: 'n4' },
    ],
  };
}

it.each(['', '  ', '\t\n'])(
  'keeps error when name contains only whitespace (%j)',
  (name) => {
    const result = validateWorkflow({ ...example(), name }, context);
    expect(result).toMatchObject({
      definition: null,
      errors: [{ code: 'workflow-name-required', path: ['name'] }],
    });
  },
);

/** In the example, a node with the same ID is replaced with `node`. */
function withNode(node: NodeDefinition): WorkflowDefinition {
  const definition = example();
  definition.nodes = definition.nodes.map((existing) =>
    existing.id === node.id ? node : existing,
  );
  return definition;
}

const codes = (issues: Issue[]) => issues.map((issue) => issue.code);

describe('validateWorkflow', () => {
  it('validates explicit defaults without requiring the rest of the input', () => {
    const def = example();
    def.input = {
      type: 'object',
      required: ['url', 'enabled', 'limit'],
      properties: {
        url: { type: 'string' },
        enabled: { type: 'boolean', default: false },
        limit: { type: 'integer', default: 0 },
        mode: { enum: ['fast', 'slow'], default: 'slow' },
      },
    };
    expect(validateWorkflow(def, context).errors).toEqual([]);
  });

  it.each([
    [{ type: 'integer', default: '0' }, 'value-type'],
    [{ type: 'number', minimum: 1, default: 0 }, 'value-range'],
    [{ enum: ['fast', 'slow'], default: 'other' }, 'value-choice'],
    [{ type: 'string', default: '  ' }, 'value-required'],
    [{ $ref: '#/definitions/count', default: false }, 'value-type'],
  ])(
    'rejects invalid defaults at the right input path (%j)',
    (property, code) => {
      const def = example();
      def.input = {
        type: 'object',
        definitions: { count: { type: 'integer' } },
        properties: {
          'opt.key': {
            type: 'object',
            required: ['a/b~c'],
            properties: { 'a/b~c': property },
          },
        },
      };
      expect(validateWorkflow(def, context).errors).toMatchObject([
        {
          code: 'input-default',
          path: ['input'],
          params: { detail: { code, params: { path: ['opt.key', 'a/b~c'] } } },
        },
      ]);
    },
  );

  it('keeps plain text defaults outside the input contract', () => {
    const def = example();
    delete def.input;
    def.ui.manualText = 'Summarize the changes.';
    expect(validateWorkflow(def, context).errors).toEqual([]);
    def.ui.manualText = '  ';
    expect(codes(validateWorkflow(def, context).errors)).toEqual([
      'manual-text-blank',
    ]);
  });

  it('returns definition when no issues and no errors or warnings', () => {
    const input = example();

    expect(validateWorkflow(input, context)).toEqual({
      definition: input,
      errors: [],
      warnings: [],
    });
  });

  it('returns only format error when format is invalid', () => {
    const result = validateWorkflow({ ...example(), version: 2 }, context);

    expect(result).toEqual({
      definition: null,
      errors: [
        {
          path: ['version'],
          code: 'field-const',
          params: { field: 'version', value: '1' },
          message: 'version: Only 1 is allowed.',
        },
      ],
      warnings: [],
    });
  });

  it('does not return definition when error exists', () => {
    const result = validateWorkflow({ ...example(), start: 'n9' }, context);

    expect(result.errors).not.toEqual([]);
    expect(result.definition).toBeNull();
  });

  it('returns definition when only warnings exist', () => {
    const input = { ...example(), triggers: [] };

    const result = validateWorkflow(input, context);

    expect(result.errors).toEqual([]);
    expect(result.warnings).toMatchObject([
      { code: 'no-trigger', path: ['triggers'] },
    ]);
    expect(result.definition).toBe(input);
  });
});

describe('validateWorkflow: ID', () => {
  it('returns one error per duplicated node ID', () => {
    const input = example();
    input.nodes.push(agent('n3'), agent('n3'));

    const { errors } = validateWorkflow(input, context);

    expect(errors.filter((issue) => issue.code === 'duplicate-id')).toEqual([
      {
        code: 'duplicate-id',
        message: expect.stringContaining('n3'),
        node: 'n3',
      },
    ]);
  });

  it('returns error when trigger ID is duplicated', () => {
    const input = example();
    input.triggers.push({ id: 't1', on: 'cli' });

    const { errors } = validateWorkflow(input, context);

    expect(errors).toEqual([
      {
        code: 'duplicate-id',
        message: expect.stringContaining('t1'),
        trigger: 't1',
      },
    ]);
  });

  it('allows node and trigger to share the same ID', () => {
    const input = example();
    input.triggers.push({ id: 'n1', on: 'cli' });

    expect(validateWorkflow(input, context).errors).toEqual([]);
  });

  it('prevents using input with node ID', () => {
    const input = example();
    input.nodes.push(agent('input'));
    input.edges.push({ from: 'n4', to: 'input' });

    const { errors } = validateWorkflow(input, context);

    expect(errors).toEqual([
      { code: 'reserved-id', message: expect.any(String), node: 'input' },
    ]);
  });

  it('allows using input with trigger ID', () => {
    const input = example();
    input.triggers.push({ id: 'input', on: 'cli' });

    expect(validateWorkflow(input, context).errors).toEqual([]);
  });
});

describe('validates workflow: start node connection', () => {
  it('returns error when node has no start', () => {
    const { errors } = validateWorkflow({ ...example(), start: 'n9' }, context);

    expect(errors).toEqual([
      {
        code: 'start-missing',
        path: ['start'],
        message: expect.stringContaining('n9'),
      },
    ]);
  });

  it('keeps error when start is left blank', () => {
    const { errors, warnings } = validateWorkflow(
      { ...example(), start: '' },
      context,
    );

    expect(errors).toEqual([
      {
        code: 'start-missing',
        path: ['start'],
        message: 'Select a start node.',
      },
    ]);
    expect(warnings).toEqual([]);
  });

  it('does not warn about disconnected nodes when no start node', () => {
    const { warnings } = validateWorkflow(
      { ...example(), start: 'n9' },
      context,
    );

    expect(warnings).toEqual([]);
  });

  it('returns error when node has no end connection', () => {
    const input = example();
    input.edges.push({ from: 'n4', to: 'n9' }, { from: 'n8', to: 'n1' });

    const { errors } = validateWorkflow(input, context);

    expect(errors).toEqual([
      {
        code: 'edge-unknown-node',
        params: { edge: 'n4 → n9' },
        message: expect.stringContaining('n4 → n9'),
        node: 'n4',
      },
      {
        code: 'edge-unknown-node',
        params: { edge: 'n8 → n1' },
        message: expect.stringContaining('n8 → n1'),
        node: 'n1',
      },
    ]);
  });

  it('returns error when adding when to non-conditional node output', () => {
    const input = example();
    input.edges[0] = { from: 'n1', to: 'n2', when: 'match' };

    const { errors } = validateWorkflow(input, context);

    expect(errors).toEqual([
      {
        code: 'edge-when',
        message: expect.stringContaining('n1 → n2'),
        node: 'n1',
      },
    ]);
  });

  it('returns error when conditional node output has no when', () => {
    const input = example();
    input.edges[2] = { from: 'n2', to: 'n4' };

    const { errors } = validateWorkflow(input, context);

    expect(codes(errors)).toEqual(['switch-edge', 'switch-connections']);
  });

  it('returns error when non-conditional node has two outputs', () => {
    const input = example();
    input.nodes.push(agent('n5'));
    input.edges.push({ from: 'n3', to: 'n5' });

    const { errors } = validateWorkflow(input, context);

    expect(errors).toEqual([
      { code: 'edge-count', message: expect.any(String), node: 'n3' },
    ]);
  });

  it('returns error when two connections to one branch of conditional node', () => {
    const input = example();
    input.nodes.push(agent('n5'));
    input.edges.push({ from: 'n2', to: 'n5', when: 'default' });

    const { errors } = validateWorkflow(input, context);

    expect(errors).toEqual([
      {
        code: 'switch-connections',
        message: expect.any(String),
        node: 'n2',
      },
    ]);
  });

  it('does not return error when one connection to true and one to false', () => {
    expect(codes(validateWorkflow(example(), context).errors)).not.toContain(
      'edge-count',
    );
  });

  it('returns an error if circular connections exist', () => {
    const input = example();
    input.nodes.push(condition('n5', 'n4'));
    input.edges.push(
      { from: 'n4', to: 'n5' },
      { from: 'n5', to: 'n1', when: 'default' },
      { from: 'n5', to: 'n1', when: 'match' },
    );

    const { errors } = validateWorkflow(input, context);

    expect(errors).toEqual([{ code: 'cycle', message: expect.any(String) }]);
  });

  it('warns when a node is not reached from start', () => {
    const input = example();
    input.nodes.push(agent('n5'));

    const result = validateWorkflow(input, context);

    expect(result.errors).toEqual([]);
    expect(result.warnings).toEqual([
      {
        code: 'unreachable',
        message: expect.stringContaining('n5'),
        node: 'n5',
      },
    ]);
  });

  it('does not separately warn that a referenced node may not have been executed', () => {
    const input = example();
    input.nodes.push(agent('n5'), notify('n6', { title: 'n5' }));
    input.edges.push({ from: 'n5', to: 'n6' });

    const { warnings } = validateWorkflow(input, context);

    expect(codes(warnings)).toEqual(['unreachable', 'unreachable']);
  });

  it('requires the default connection of a branch', () => {
    const input = example();
    input.edges.splice(2, 1);
    expect(codes(validateWorkflow(input, context).errors)).toEqual([
      'switch-connections',
    ]);
  });
});

describe('validates workflow: reference', () => {
  it('references base variables from the first node and batch operations without checking inputs or nodes', () => {
    const definition = example();
    definition.taskMode = 'batch';
    definition.nodes[0] = agent('n1', {
      prompt: { template: BUILTIN_REFS.map((ref) => `{{ ${ref} }}`).join(' ') },
    });
    definition.nodes[1] = condition('n2', '$trigger.on');
    definition.nodes[3] = notify('n4', {
      title: '$task.title',
      body: { template: '{{$now}} {{input}}' },
    });
    expect(validateWorkflow(definition, context)).toMatchObject({
      errors: [],
      warnings: [],
    });
  });

  it('cannot save unregistered base variables and sub-properties and keeps fixed values unchanged', () => {
    const definition = example();
    definition.nodes[0] = agent('n1', { prompt: '{{$env}}' });
    definition.nodes[1] = condition('n2', '$task');
    definition.nodes[3] = notify('n4', {
      title: { value: '{{$task}}' },
      body: { template: '{{$task.title.extra}} {{$env.HOME}}' },
    });
    const { errors } = validateWorkflow(definition, context);
    expect(errors).toMatchObject([
      { code: 'ref-unknown-builtin', node: 'n2', path: ['left'] },
      { code: 'ref-unknown-builtin', node: 'n4', path: ['inputs', 'body'] },
      { code: 'ref-unknown-builtin', node: 'n4', path: ['inputs', 'body'] },
    ]);
  });

  it('returns an error if the comparison value in a condition node is not a reference type', () => {
    const { errors } = validateWorkflow(
      withNode(condition('n2', 'n1.')),
      context,
    );

    expect(errors).toEqual([
      {
        path: ['left'],
        code: 'ref-syntax',
        params: { ref: 'n1.' },
        message: expect.stringContaining('n1.'),
        node: 'n2',
      },
    ]);
  });

  it.each(['title: value of a.b', '__proto__', '~/'])(
    'preserves the reference path associated with input name %s',
    (name) => {
      const definition = withNode(send('n4', { [name]: 'gone.property' }));
      const { errors } = validateWorkflow(definition, context);
      expect(errors).toContainEqual(
        expect.objectContaining({
          code: 'ref-unknown-node',
          node: 'n4',
          path: ['inputs', name],
        }),
      );
    },
  );

  it('validates the input reference of a plugin node', () => {
    const input = withNode(send('n4', { text: '리뷰.summary' }));
    input.nodes.push(notify('n5', { title: 'n 1', body: '' }));
    input.edges.push({ from: 'n4', to: 'n5' });

    const { errors } = validateWorkflow(input, context);

    expect(errors).toEqual([
      {
        path: ['inputs', 'text'],
        code: 'ref-syntax',
        params: { ref: '리뷰.summary' },
        message: expect.stringContaining('리뷰.summary'),
        node: 'n4',
      },
      {
        path: ['inputs', 'title'],
        code: 'ref-syntax',
        params: { ref: 'n 1' },
        message: expect.stringContaining('n 1'),
        node: 'n5',
      },
      {
        path: ['inputs', 'body'],
        code: 'ref-syntax',
        params: { ref: '' },
        message: expect.any(String),
        node: 'n5',
      },
    ]);
  });

  it('does not treat literal bindings as references', () => {
    const input = withNode(send('n4', { text: { value: 'n 1' } }));
    input.nodes.push(notify('n5', { title: { value: 'Done' } }));
    input.edges.push({ from: 'n4', to: 'n5' });

    expect(validateWorkflow(input, context)).toMatchObject({
      errors: [],
      warnings: [],
    });
  });

  it('throws error when pointing to a nonexistent node', () => {
    const { errors } = validateWorkflow(
      withNode(condition('n2', 'n9.mine')),
      context,
    );

    expect(errors).toEqual([
      {
        path: ['left'],
        code: 'ref-unknown-node',
        params: { ref: 'n9.mine' },
        message: expect.stringContaining('n9.mine'),
        node: 'n2',
      },
    ]);
  });

  it('throws error when pointing to a node that runs later', () => {
    const { errors } = validateWorkflow(
      withNode(condition('n2', 'n3')),
      context,
    );

    expect(errors).toEqual([
      {
        path: ['left'],
        code: 'ref-never-before',
        params: { ref: 'n3' },
        message: expect.stringContaining('n3'),
        node: 'n2',
      },
    ]);
  });

  it('throws error when pointing to itself', () => {
    const { errors } = validateWorkflow(
      withNode(send('n4', { text: 'n4' })),
      context,
    );

    expect(errors).toEqual([
      {
        path: ['inputs', 'text'],
        code: 'ref-never-before',
        params: { ref: 'n4' },
        message: expect.any(String),
        node: 'n4',
      },
    ]);
  });

  it('can point to any node as input for a trigger', () => {
    const input = withNode(condition('n2', 'input.pr'));
    input.nodes.push(notify('n5', { title: 'input' }));
    input.edges.push({ from: 'n4', to: 'n5' });

    expect(validateWorkflow(input, context)).toMatchObject({
      errors: [],
      warnings: [],
    });
  });

  it('warns when pointing to a node in only one branch', () => {
    const result = validateWorkflow(
      withNode(send('n4', { text: 'n3' })),
      context,
    );

    expect(result.errors).toEqual([]);
    expect(result.warnings).toEqual([
      {
        path: ['inputs', 'text'],
        code: 'ref-maybe-missing',
        params: { ref: 'n3' },
        message: expect.stringContaining('n3'),
        node: 'n4',
      },
    ]);
  });

  it('keeps reference to entire array but does not allow direct property access', () => {
    const def = example();
    def.taskMode = 'batch';
    def.input = { type: 'object', properties: { repo: { type: 'string' } } };
    def.nodes[0] = agent('n1', { prompt: { template: '{{input.repo}}' } });
    def.nodes[1] = condition('n2', 'input.repo');
    def.nodes[3] = send('n4', { text: 'input.repo' });
    expect(validateWorkflow(def, context).errors).toEqual(
      ['n1', 'n2', 'n4'].map((node) =>
        expect.objectContaining({ node, code: 'ref-unknown-property' }),
      ),
    );
    def.nodes[0] = agent('n1', { prompt: { template: '{{input}}' } });
    def.nodes[1] = condition('n2', 'input');
    def.nodes[3] = send('n4', { text: 'input' });
    expect(validateWorkflow(def, context).errors).toEqual([]);
  });

  it('verifies property name at each step when referencing nested path', () => {
    const nested = {
      type: 'object',
      properties: {
        a: { type: 'object', properties: { b: { type: 'boolean' } } },
      },
    };
    const def = example();
    def.input = nested;
    def.nodes[0] = agent('n1', { output: nested });
    def.nodes[1] = condition('n2', 'n1.a.b');
    def.nodes[3] = send('n4', { text: 'input.a.b' });
    expect(validateWorkflow(def, context)).toMatchObject({
      errors: [],
      warnings: [],
    });
    def.nodes[1] = condition('n2', 'n1.a.other');
    def.nodes[3] = send('n4', { text: 'input.a.b.c' });
    expect(validateWorkflow(def, context).warnings).toEqual([
      expect.objectContaining({ node: 'n2', code: 'ref-unknown-property' }),
      expect.objectContaining({ node: 'n4', code: 'ref-unknown-property' }),
    ]);
  });

  it('warns when pointing to a property not in output schema', () => {
    const result = validateWorkflow(
      withNode(condition('n2', 'n1.author')),
      context,
    );

    expect(result.errors).toEqual([]);
    expect(result.warnings).toEqual([
      {
        path: ['left'],
        code: 'ref-unknown-property',
        params: { ref: 'n1.author' },
        message: expect.stringContaining('n1.author'),
        node: 'n2',
      },
    ]);
  });

  it('warns when pointing to a property of a node that outputs text', () => {
    // When an agent node has no output schema, reading the property as text causes an error when execution starts.
    const input = withNode(agent('n1'));
    const { errors, warnings } = validateWorkflow(input, context);

    expect(errors).toEqual([]);
    expect(warnings.length).toBeGreaterThan(0);
    for (const warning of warnings) {
      expect(warning).toEqual({
        path: warning.node === 'n2' ? ['left'] : ['inputs', 'text'],
        code: 'ref-unknown-property',
        params: { ref: warning.node === 'n2' ? 'n1.mine' : 'n1.summary' },
        message: expect.stringMatching(
          /text, which has no properties: n1\.\w+$/,
        ),
        node: expect.any(String),
      });
    }
  });

  it('keeps warning when pointing to a node with result of type string', () => {
    const input = withNode(agent('n1'));
    input.nodes = input.nodes.map((node) =>
      node.id === 'n2' ? condition('n2', 'n1') : node,
    );
    const { warnings } = validateWorkflow(input, context);

    expect(warnings.filter((warning) => warning.node === 'n2')).toEqual([]);
  });

  it('returns warning when pointing to a property not in input schema', () => {
    const { warnings } = validateWorkflow(
      withNode(send('n4', { text: 'input.issue' })),
      context,
    );

    expect(warnings).toEqual([
      {
        path: ['inputs', 'text'],
        code: 'ref-unknown-property',
        params: { ref: 'input.issue' },
        message: expect.stringContaining('input.issue'),
        node: 'n4',
      },
    ]);
  });

  it('does not validate properties when pointing to entire result', () => {
    expect(
      validateWorkflow(withNode(condition('n2', 'n1')), context).warnings,
    ).toEqual([]);
  });

  it('does not validate properties when schema has no property list', () => {
    const input = withNode(agent('n1', { output: { type: 'object' } }));
    delete input.input;
    input.nodes.push(notify('n5', { title: 'input.title' }));
    input.edges.push({ from: 'n4', to: 'n5' });

    expect(validateWorkflow(input, context).warnings).toEqual([]);
  });
});

describe('returns no result for validateWorkflow: node that produces no result', () => {
  it('returns error when pointing to a condition node', () => {
    const { errors } = validateWorkflow(
      withNode(send('n4', { text: 'n2' })),
      context,
    );

    expect(errors).toEqual([
      {
        path: ['inputs', 'text'],
        code: 'ref-no-result',
        params: { ref: 'n2' },
        message: 'inputs.text — The referenced node produces no result: n2',
        node: 'n4',
      },
    ]);
  });

  it('returns error when pointing to a plugin node without output schema even in condition value', () => {
    const input = example();
    input.nodes.push(
      notify('m1', { title: { value: 'Start' } }),
      condition('c1', 'm1'),
    );
    input.nodes.push({ id: 'end', name: 'End', type: 'end', outcome: 'done' });
    input.edges.push(
      { from: 'n4', to: 'm1' },
      { from: 'm1', to: 'c1' },
      { from: 'c1', to: 'end', when: 'match' },
      { from: 'c1', to: 'end', when: 'default' },
    );

    const { errors } = validateWorkflow(input, context);

    expect(errors).toEqual([
      {
        path: ['left'],
        code: 'ref-no-result',
        params: { ref: 'm1' },
        message: expect.stringMatching(/^left — .*: m1$/),
        node: 'c1',
      },
    ]);
  });

  it('allows pointing to a plugin node with output schema', () => {
    const input = example();
    input.nodes.push(notify('m1', { title: 'n4.messageId' }));
    input.edges.push({ from: 'n4', to: 'm1' });

    expect(validateWorkflow(input, context).errors).toEqual([]);
  });

  it('does not validate if node belongs to an unloaded plugin', () => {
    const input = withNode(plugin('n4', 'slack/post'));
    input.nodes.push(notify('m1', { title: 'n4' }));
    input.edges.push({ from: 'n4', to: 'm1' });

    expect(codes(validateWorkflow(input, context).errors)).toEqual([]);
  });
});

describe('runs validateWorkflow: string template', () => {
  /** The body of the notification-sending node m1 placed after n4 is set as a string template. */
  const withTemplate = (template: string) => {
    const input = example();
    input.nodes.push(
      notify('m1', { title: { value: 'Done' }, body: { template } }),
    );
    input.edges.push({ from: 'n4', to: 'm1' });
    return input;
  };

  it('accepts valid references in all placeholders', () => {
    expect(
      validateWorkflow(
        withTemplate('{{n1.summary}} / {{ input.pr }} / {{n4}} {{ literal'),
        context,
      ),
    ).toMatchObject({ errors: [], warnings: [] });
  });

  it('performs same reference check as reference, prefixes input name', () => {
    const { errors, warnings } = validateWorkflow(
      withTemplate('{{n9.x}}{{ n 1 }}{{}}{{n2}}{{m1}}{{n3}}{{n1.author}}'),
      context,
    );

    expect(errors).toEqual([
      {
        path: ['inputs', 'body'],
        code: 'ref-unknown-node',
        params: { ref: 'n9.x' },
        message: 'inputs.body — The referenced node does not exist: n9.x',
        node: 'm1',
      },
      {
        path: ['inputs', 'body'],
        code: 'ref-syntax',
        params: { ref: '{{ n 1 }}' },
        message: expect.stringMatching(
          /^Invalid reference "\{\{ n 1 \}\}" in inputs\.body\./,
        ),
        node: 'm1',
      },
      {
        path: ['inputs', 'body'],
        code: 'ref-syntax',
        params: { ref: '{{}}' },
        message: expect.stringMatching(
          /^Invalid reference "\{\{\}\}" in inputs\.body\./,
        ),
        node: 'm1',
      },
      {
        path: ['inputs', 'body'],
        code: 'ref-no-result',
        params: { ref: 'n2' },
        message: expect.stringMatching(/^inputs\.body — .*: n2$/),
        node: 'm1',
      },
      {
        path: ['inputs', 'body'],
        code: 'ref-no-result',
        params: { ref: 'm1' },
        message: expect.stringMatching(/^inputs\.body — .*: m1$/),
        node: 'm1',
      },
    ]);
    expect(warnings).toEqual([
      {
        path: ['inputs', 'body'],
        code: 'ref-maybe-missing',
        params: { ref: 'n3' },
        message: expect.stringMatching(/^inputs\.body — .*: n3$/),
        node: 'm1',
      },
      {
        path: ['inputs', 'body'],
        code: 'ref-unknown-property',
        params: { ref: 'n1.author' },
        message: expect.stringMatching(/^inputs\.body — .*: n1\.author$/),
        node: 'm1',
      },
    ]);
  });

  it('errors when used with non-text input', () => {
    const template = { template: '{{n1.summary}}' };
    const input = withNode(
      plugin('n4', 'github/label', {
        inputs: {
          title: template,
          count: template,
          labels: template,
          note: template,
          any: template,
        },
      }),
    );

    expect(validateWorkflow(input, context).errors).toEqual([
      {
        path: ['inputs', 'count'],
        code: 'template-not-text',
        params: { field: 'count', expected: 'number' },
        message: expect.stringMatching(/^Input count of /),
        node: 'n4',
      },
      {
        path: ['inputs', 'labels'],
        code: 'template-not-text',
        params: { field: 'labels', expected: 'array' },
        message: expect.stringMatching(/^Input labels of /),
        node: 'n4',
      },
    ]);
  });

  it('unknown plugin node does not validate input type', () => {
    const { errors } = validateWorkflow(
      withNode(
        plugin('n4', 'slack/post', { inputs: { count: { template: '' } } }),
      ),
      context,
    );

    expect(errors).toEqual([]);
  });
});

describe('validates workflow: agent node prompt', () => {
  /** The prompt of the agent node a1 placed after n4 */
  const withPrompt = (prompt: AgentNode['prompt']) => {
    const input = example();
    input.nodes.push(agent('a1', { prompt }));
    input.edges.push({ from: 'n4', to: 'a1' });
    return input;
  };

  it('accepts valid references in a prompt template', () => {
    expect(
      validateWorkflow(
        withPrompt({
          template:
            'Post {{n1.summary}} to {{ input.pr }} and check {{n4.messageId}}',
        }),
        context,
      ),
    ).toMatchObject({ errors: [], warnings: [] });
  });

  it('performs same reference check as reference, sets prompt as prompt', () => {
    const { errors, warnings } = validateWorkflow(
      withPrompt({
        template:
          '{{n9.x}}{{ n 1 }}{{n2}}{{a1}}{{n3}}{{n1.author}}{{input.repo}}',
      }),
      context,
    );

    expect(errors).toEqual([
      {
        path: ['prompt'],
        code: 'ref-unknown-node',
        params: { ref: 'n9.x' },
        message: 'prompt — The referenced node does not exist: n9.x',
        node: 'a1',
      },
      {
        path: ['prompt'],
        code: 'ref-syntax',
        params: { ref: '{{ n 1 }}' },
        message: expect.stringMatching(
          /^Invalid reference "\{\{ n 1 \}\}" in prompt\./,
        ),
        node: 'a1',
      },
      {
        path: ['prompt'],
        code: 'ref-no-result',
        params: { ref: 'n2' },
        message: expect.stringMatching(/^prompt — .*: n2$/),
        node: 'a1',
      },
      {
        path: ['prompt'],
        code: 'ref-never-before',
        params: { ref: 'a1' },
        message: expect.stringMatching(/^prompt — .*: a1$/),
        node: 'a1',
      },
    ]);
    expect(warnings).toEqual([
      {
        path: ['prompt'],
        code: 'ref-maybe-missing',
        params: { ref: 'n3' },
        message: expect.stringMatching(/^prompt — .*: n3$/),
        node: 'a1',
      },
      {
        path: ['prompt'],
        code: 'ref-unknown-property',
        params: { ref: 'n1.author' },
        message: expect.stringMatching(
          /^prompt — .*output schema.*: n1\.author$/,
        ),
        node: 'a1',
      },
      {
        path: ['prompt'],
        code: 'ref-unknown-property',
        params: { ref: 'input.repo' },
        message: expect.stringMatching(
          /^prompt — .*input schema.*: input\.repo$/,
        ),
        node: 'a1',
      },
    ]);
  });

  it('does not interpret {{ }} in text prompts as references', () => {
    expect(
      validateWorkflow(
        withPrompt('{{n9.x}} and {{ n 1 }} are examples of template syntax'),
        context,
      ),
    ).toMatchObject({ errors: [], warnings: [] });
  });

  it('also sets reference as node name in string template prompt', () => {
    const input = withPrompt({ template: '{{n3}}' });
    for (const node of input.nodes) {
      if (node.id === 'n3') node.name = 'Fix';
    }

    expect(validateWorkflow(input, context).warnings).toEqual([
      {
        path: ['prompt'],
        code: 'ref-maybe-missing',
        params: { ref: 'Fix' },
        message: expect.stringMatching(/^prompt — .*: Fix$/),
        node: 'a1',
      },
    ]);
  });
});

describe('validates workflow: message node name', () => {
  /** Assign a different name than the ID to the assistant node. */
  const named = (definition: WorkflowDefinition) => {
    const names: Record<string, string> = {
      n1: 'Code review',
      n2: 'Is this my PR?',
      n3: 'Fix',
      n4: 'Report',
    };
    for (const node of definition.nodes) node.name = names[node.id] ?? '';
    return definition;
  };

  it('references node names', () => {
    const input = named(withNode(condition('n2', 'n1.author')));

    expect(validateWorkflow(input, context).warnings).toEqual([
      {
        path: ['left'],
        code: 'ref-unknown-property',
        params: { ref: 'Code review.author' },
        message:
          'left — The referenced property is missing from the output schema: Code review.author',
        node: 'n2',
      },
    ]);
  });

  it('references node names within string templates', () => {
    const input = named(
      withNode(send('n4', { text: { template: '{{n2}} {{n3}}' } })),
    );
    const result = validateWorkflow(input, context);

    expect(result.errors).toEqual([
      {
        path: ['inputs', 'text'],
        code: 'ref-no-result',
        params: { ref: 'Is this my PR?' },
        message:
          'inputs.text — The referenced node produces no result: Is this my PR?',
        node: 'n4',
      },
    ]);
    expect(result.warnings).toEqual([
      {
        path: ['inputs', 'text'],
        code: 'ref-maybe-missing',
        params: { ref: 'Fix' },
        message: expect.stringMatching(/: Fix$/),
        node: 'n4',
      },
    ]);
  });

  it("connections, unreachable nodes, session targets use node names. If no name or node doesn't exist, use IDs", () => {
    const input = named(
      withNode(agent('n3', { session: { mode: 'continue', from: 'n2' } })),
    );
    input.nodes.push(
      agent('n5', { name: '' }),
      agent('n6', { name: 'Isolated node' }),
    );
    input.edges[0] = { from: 'n1', to: 'n2', when: 'match' };
    input.edges.push({ from: 'n4', to: 'n9' });

    const result = validateWorkflow(input, context);

    expect(result.errors.map((issue) => issue.message)).toEqual([
      expect.stringMatching(/: Code review → Is this my PR\?$/),
      expect.stringMatching(/: Report → n9$/),
      expect.stringMatching(/: Is this my PR\?$/),
    ]);
    expect(result.warnings.map((issue) => issue.message)).toEqual([
      expect.stringMatching(/^Node n5 is unreachable/),
      expect.stringMatching(/^Node Isolated node is unreachable/),
    ]);
  });
});

describe('validateWorkflow: agent', () => {
  it('unregistered agents trigger warnings and can be saved', () => {
    const { warnings, errors } = validateWorkflow(
      withNode(agent('n3', { agent: 'gemini' })),
      context,
    );

    expect(errors).toEqual([]);
    expect(warnings).toEqual([
      {
        code: 'unknown-agent',
        path: ['agent'],
        params: { agent: 'gemini' },
        message: expect.stringContaining('gemini'),
        node: 'n3',
      },
    ]);
  });

  it("if no agent is specified, it's an error for that node. No default agent exists", () => {
    const input = example();
    delete (input.nodes[2] as Partial<AgentNode>).agent;

    expect(validateWorkflow(input, context)).toEqual({
      definition: null,
      errors: [
        {
          path: ['agent'],
          code: 'select-agent',
          message: 'nodes[2].agent: Select an agent.',
          node: 'n3',
        },
      ],
      warnings: [],
    });
  });

  it('trigger to fetch agent list also fails if no agent is specified', () => {
    const input = example();
    input.triggers[0] = {
      id: 't1',
      on: 'list',
      from: { agent: { model: 'sonnet', prompt: 'Find PRs' } },
    } as unknown as WorkflowDefinition['triggers'][number];

    expect(validateWorkflow(input, context).errors).toEqual([
      {
        path: ['from', 'agent', 'agent'],
        code: 'select-agent',
        message: 'triggers[0].from.agent.agent: Select an agent.',
        trigger: 't1',
      },
    ]);
  });
});

describe('validateWorkflow: session reuse', () => {
  const continueFrom = (from: string, more: Partial<AgentNode> = {}) =>
    withNode(agent('n3', { session: { mode: 'continue', from }, ...more }));

  it("if target node doesn't exist, it's an error", () => {
    const { errors } = validateWorkflow(continueFrom('n9'), context);

    expect(errors).toEqual([
      {
        code: 'session-from',
        path: ['session', 'from'],
        message: expect.stringContaining('n9'),
        node: 'n3',
      },
    ]);
  });

  it("if target is not an agent node, it's an error", () => {
    const { errors } = validateWorkflow(continueFrom('n2'), context);

    expect(errors).toEqual([
      {
        code: 'session-from',
        path: ['session', 'from'],
        message: expect.stringContaining('n2'),
        node: 'n3',
      },
    ]);
  });

  it('returns error when target is itself', () => {
    const { errors } = validateWorkflow(continueFrom('n3'), context);

    expect(errors).toEqual([
      {
        code: 'session-from',
        path: ['session', 'from'],
        message: expect.any(String),
        node: 'n3',
      },
    ]);
  });

  it('returns error when target cannot run before this node', () => {
    const input = continueFrom('n5');
    input.nodes.push(agent('n5'));
    input.edges.push({ from: 'n4', to: 'n5' });

    const { errors } = validateWorkflow(input, context);

    expect(errors).toEqual([
      {
        code: 'session-from',
        path: ['session', 'from'],
        message: expect.stringContaining('n5'),
        node: 'n3',
      },
    ]);
  });

  it('returns error when target and agent differ', () => {
    const { errors } = validateWorkflow(
      continueFrom('n1', { agent: 'codex' }),
      context,
    );

    expect(errors).toEqual([
      {
        code: 'session-from',
        path: ['session', 'from'],
        message: expect.stringContaining('same agent'),
        node: 'n3',
      },
    ]);
  });

  it('keeps session for nodes with same agent', () => {
    const input = continueFrom('n1', { agent: 'claude' });

    expect(validateWorkflow(input, context).errors).toEqual([]);
  });

  it('returns error when agent is same but model differs', () => {
    expect(
      validateWorkflow(continueFrom('n1', { model: 'opus' }), context).errors,
    ).toMatchObject([
      {
        code: 'session-from',
        path: ['session', 'from'],
        message: expect.stringContaining('same model'),
      },
    ]);
  });
  it('keeps session for nodes in some paths cannot be specified', () => {
    const input = example();
    input.nodes[3] = agent('n4', { session: { mode: 'continue', from: 'n3' } });
    expect(validateWorkflow(input, context).errors).toMatchObject([
      { code: 'session-from', path: ['session', 'from'], node: 'n4' },
    ]);
  });
});

describe('validates workflow: trigger', () => {
  it('defines trigger-specific checks for each trigger with surrounding context', () => {
    const calls: Parameters<ValidateContext['checkTrigger']>[] = [];
    const input = example();

    validateWorkflow(input, {
      ...context,
      checkTrigger: (...args) => {
        calls.push(args);
        return [];
      },
    });

    expect(calls.map(([trigger]) => trigger.id)).toEqual(['t1', 't2']);
    expect(calls[0]?.[1]).toEqual(input);
    expect(calls[0]?.[2]).toMatchObject({ agents: context.agents });
  });

  it('attaches trigger ID to issues found by check type for error and warning', () => {
    const result = validateWorkflow(example(), {
      ...context,
      checkTrigger: (trigger) =>
        trigger.on === 'cron'
          ? [
              {
                level: 'error',
                code: 'cron',
                path: ['cron'],
                message: 'expression error',
              },
              {
                level: 'warning',
                code: 'unknown-plugin',
                path: ['use'],
                message: 'Warning',
              },
            ]
          : [],
    });

    expect(result).toEqual({
      definition: null,
      errors: [
        {
          code: 'cron',
          path: ['cron'],
          message: 'expression error',
          trigger: 't2',
        },
      ],
      warnings: [
        {
          code: 'unknown-plugin',
          path: ['use'],
          message: 'Warning',
          trigger: 't2',
        },
      ],
    });
  });
});

describe('validates workflow: plugin node', () => {
  /** Replace the assistant n4 with a plugin node using the `use` directive. */
  const withPlugin = (use: string, more: Partial<PluginNode> = {}) =>
    withNode(plugin('n4', use, more));

  it('warns when node is not in loaded plugin', () => {
    const result = validateWorkflow(
      withPlugin('slack/post', {
        profile: 'profile_gone',
        inputs: { whatever: { value: 1 } },
      }),
      context,
    );

    expect(result.errors).toEqual([]);
    expect(result.warnings).toEqual([
      {
        code: 'unknown-plugin',
        path: ['use'],
        params: { use: 'slack/post' },
        message: expect.stringContaining('slack/post'),
        node: 'n4',
      },
    ]);
  });

  it('throws error when node links with name not in input schema', () => {
    const { errors } = validateWorkflow(
      withNode(send('n4', { text: 'n1.summary', channel: { value: '#dev' } })),
      context,
    );

    expect(errors).toEqual([
      {
        path: ['inputs', 'channel'],
        code: 'plugin-input-unknown',
        params: { field: 'channel' },
        message: expect.stringMatching(/: channel$/),
        node: 'n4',
      },
    ]);
  });

  it('ignores input names when input schema has no property list', () => {
    const result = validateWorkflow(
      withPlugin('jira/comment', {
        profile: 'profile_jira_server',
        inputs: { project: { value: 'YC' } },
      }),
      {
        ...context,
        profiles: [
          { id: 'profile_jira_server', plugin: 'jira', type: 'server' },
        ],
      },
    );

    expect(result).toMatchObject({ errors: [], warnings: [] });
  });

  it('throws error when node has no input schema regardless of input name', () => {
    const { errors } = validateWorkflow(
      withPlugin('chef-core/beep', { inputs: { sound: { value: 'ding' } } }),
      context,
    );

    expect(errors).toEqual([
      {
        path: ['inputs', 'sound'],
        code: 'plugin-input-unknown',
        params: { field: 'sound' },
        message: expect.stringMatching(/: sound$/),
        node: 'n4',
      },
    ]);
  });

  it('warns when essential inputs are missing', () => {
    const result = validateWorkflow(
      withNode(send('n4', { chatId: { value: '42' } })),
      context,
    );

    expect(result.errors).toEqual([]);
    expect(result.warnings).toEqual([
      {
        path: ['inputs', 'text'],
        code: 'plugin-input-missing',
        params: { field: 'text' },
        message: expect.stringMatching(/: text$/),
        node: 'n4',
      },
    ]);
  });

  it('checks for essential inputs even when no inputs are provided', () => {
    const { warnings } = validateWorkflow(withNode(send('n4')), context);

    expect(codes(warnings)).toEqual(['plugin-input-missing']);
  });
});

describe('validates workflow: plugin profile', () => {
  /** In assistant n4 (Telegram send, using a bot plugin profile), select only the chosen plugin profile. */
  const choosing = (profile: string | undefined) => {
    const node = send('n4', { text: 'n1.summary' });
    if (profile === undefined) delete node.profile;
    else node.profile = profile;
    return withNode(node);
  };

  it('works when selecting a plugin profile of the type in a node that uses it', () => {
    expect(validateWorkflow(choosing('profile_bot'), context)).toMatchObject({
      errors: [],
      warnings: [],
    });
  });

  it('warns when plugin profile is not selected', () => {
    const result = validateWorkflow(choosing(undefined), context);

    expect(result.errors).toEqual([]);
    expect(result.warnings).toEqual([
      {
        code: 'profile-missing',
        path: ['profile'],
        message: expect.stringContaining('telegram/send-message'),
        node: 'n4',
      },
    ]);
  });

  it('warns when selected plugin profile is not in saved plugin profiles', () => {
    const result = validateWorkflow(choosing('profile_gone'), context);

    expect(result.errors).toEqual([]);
    expect(result.warnings).toEqual([
      {
        code: 'profile-missing',
        path: ['profile'],
        message: expect.stringMatching(/: profile_gone$/),
        node: 'n4',
      },
    ]);
  });

  it('warns when required secret is empty in selected plugin profile', () => {
    const result = validateWorkflow(choosing('profile_bot_empty'), context);

    expect(result.errors).toEqual([]);
    expect(result.warnings).toEqual([
      {
        code: 'PROFILE_SECRET_MISSING',
        path: ['profile'],
        params: { name: 'QA', keys: ['token'] },
        message: 'Missing required secrets.',
        node: 'n4',
      },
    ]);
  });

  it('errors when selecting a different type of plugin profile for the same plugin', () => {
    const { errors } = validateWorkflow(choosing('profile_user'), context);

    expect(errors).toEqual([
      {
        code: 'profile-mismatch',
        path: ['profile'],
        message: expect.stringMatching(
          /Profile profile_user has type user for telegram/,
        ),
        node: 'n4',
      },
    ]);
  });

  it('errors when selecting a different plugin profile with the same type name', () => {
    const { errors } = validateWorkflow(choosing('profile_jira'), context);

    expect(errors).toEqual([
      {
        code: 'profile-mismatch',
        path: ['profile'],
        message: expect.stringMatching(
          /Profile profile_jira has type bot for jira/,
        ),
        node: 'n4',
      },
    ]);
  });

  it('errors when assigning a plugin profile to a node that does not use it', () => {
    const input = example();
    input.nodes.push(
      plugin('n5', 'chef-core/notify', {
        profile: 'profile_bot',
        inputs: { title: { value: 'Done' } },
      }),
    );
    input.edges.push({ from: 'n4', to: 'n5' });

    const { errors } = validateWorkflow(input, context);

    expect(errors).toEqual([
      {
        code: 'profile-unused',
        path: ['profile'],
        message: expect.stringMatching(/: profile_bot$/),
        node: 'n5',
      },
    ]);
  });
});

describe('sequential input, switch and end nodes', () => {
  const definition = () => ({
    version: 1,
    ui: { icon: { name: 'workflow', color: 'grey' } },
    name: 'Review',
    start: 'answer',
    triggers: [{ id: 'manual', on: 'manual' }],
    nodes: [
      {
        id: 'answer',
        type: 'compose',
        name: 'Answer',
        question: 'Proceed?',
        output: { type: 'string', enum: ['yes', 'no'] },
      },
      {
        id: 'route',
        type: 'switch',
        name: 'Route',
        left: 'answer',
        cases: [
          { id: 'a', value: 1 },
          { id: 'b', value: '1' },
        ],
      },
      {
        id: 'finish',
        type: 'end',
        name: 'Finish',
        outcome: 'done',
        memo: { template: 'Answer {{answer}}' },
      },
    ],
    edges: [
      { from: 'answer', to: 'route' },
      ...['a', 'b', 'default'].map((when) => ({
        from: 'route',
        to: 'finish',
        when,
      })),
    ],
  });
  const errors = (input: unknown) =>
    codes(validateWorkflow(input, context).errors);

  it('allows distinct string and number cases to share an end node', () => {
    expect(errors(definition())).toEqual([]);
  });

  it('requires exactly one outgoing edge for each case and the default', () => {
    const def = definition();
    const fallback = def.edges.pop()!;
    expect(errors(def)).toContain('switch-connections');
    def.edges.push(fallback, fallback);
    expect(errors(def)).toContain('switch-connections');
    def.edges.pop();
    def.edges.push({ from: 'route', to: 'finish', when: 'missing' });
    expect(errors(def)).toContain('switch-edge');
  });

  it('rejects duplicate or reserved case IDs and repeated values', () => {
    for (const entry of [
      { id: 'a', value: 2 },
      { id: 'default', value: 2 },
      { id: 'b', value: 1 },
    ]) {
      const def = definition();
      def.nodes[1]!.cases![1] = entry;
      expect(errors(def)).toContain('switch-cases');
    }
  });

  it('rejects empty questions, missing references and edges leaving an end', () => {
    const def = definition();
    Object.assign(def.nodes[0]!, { question: ' ' });
    Object.assign(def.nodes[2]!, {
      memo: { template: '{{route}} {{missing}}' },
    });
    def.edges.push({ from: 'finish', to: 'answer' });
    expect(errors(def)).toEqual(
      expect.arrayContaining([
        'input-question',
        'ref-no-result',
        'ref-unknown-node',
        'end-edge',
      ]),
    );
  });
});
