import { describe, expect, it } from 'vitest';
import { parseDefinition } from './schema.js';

function example() {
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
      {
        id: 'n1',
        type: 'agent',
        name: 'Review',
        agent: 'claude',
        model: 'claude-sonnet-5-5',
        permission: 'auto',
        prompt: '…',
        session: { mode: 'new' },
        output: {
          type: 'object',
          properties: {
            mine: { type: 'boolean' },
            summary: { type: 'string' },
          },
        },
      },
      {
        id: 'n2',
        type: 'switch',
        name: 'Is this my PR?',
        left: 'n1.mine',
        cases: [{ id: 'match', op: 'eq', value: true }],
      },
      {
        id: 'n3',
        type: 'agent',
        name: 'Fix',
        agent: 'claude',
        model: 'sonnet',
        prompt: '…',
        session: { mode: 'continue', from: 'n1', compact: true },
      },
      {
        id: 'n4',
        type: 'plugin',
        name: 'Report',
        use: 'telegram/send-message',
        profile: 'profile_7f2a9c1b',
        inputs: { chatId: { value: '1234' }, text: 'n1.summary' },
      },
    ],
    edges: [
      { from: 'n1', to: 'n2' },
      { from: 'n2', when: 'match', to: 'n3' },
      { from: 'n2', when: 'default', to: 'n4' },
      { from: 'n3', to: 'n4' },
    ],
  };
}

/** Issues with the definition of the politeness node reduced to a single `node` */
function messagesOfNode(node: unknown): string[] {
  return parseDefinition({ ...example(), nodes: [node] }).errors.map(
    (issue) => issue.message,
  );
}

describe('parseDefinition', () => {
  it('returns data unchanged if format is valid', () => {
    const input = example();

    const { definition, errors } = parseDefinition(input);

    expect(errors).toEqual([]);
    expect(definition).toBe(input);
  });

  it.each([null, 3, 'workflow', []])(
    'rejects %j if it is not an object',
    (input) => {
      const { definition, errors } = parseDefinition(input);

      expect(definition).toBeNull();
      expect(errors).toEqual([
        {
          code: 'workflow-type',
          message: 'The workflow definition must be an object.',
        },
      ]);
    },
  );

  it('lists required fields if none are specified', () => {
    const { definition, errors } = parseDefinition({});

    expect(definition).toBeNull();
    expect(errors.map((issue) => issue.message)).toEqual([
      'version: This field is required.',
      'name: This field is required.',
      'triggers: This field is required.',
      'start: This field is required.',
      'nodes: This field is required.',
      'edges: This field is required.',
      'ui: This field is required.',
    ]);
    expect(errors.every((issue) => issue.code === 'field-required')).toBe(true);
  });

  it('keeps only version 1', () => {
    const { errors } = parseDefinition({ ...example(), version: 2 });

    expect(errors.map((issue) => issue.message)).toEqual([
      'version: Only 1 is allowed.',
    ]);
  });

  it('reports incorrect type with position', () => {
    const { errors } = parseDefinition({
      ...example(),
      name: 3,
      nodes: {},
      edges: [{ from: 'n1', to: 2, when: 5 }, 'n1>n2'],
    });

    expect(errors.map((issue) => issue.message)).toEqual([
      'name: Expected a string.',
      'nodes: Expected an array.',
      'edges[0].to: Expected a string.',
      'edges[0].when: Expected a string.',
      'edges[1]: Expected an object.',
    ]);
  });

  it('rejects unknown fields', () => {
    const { errors } = parseDefinition({
      ...example(),
      description: 'Description',
      edges: [{ from: 'n1', to: 'n2', label: 'Next' }],
    });

    expect(errors.map((issue) => issue.message)).toEqual([
      'description: Unknown field.',
      'edges[0].label: Unknown field.',
    ]);
  });

  it('keeps input as optional', () => {
    const input: Record<string, unknown> = example();
    delete input.input;

    expect(parseDefinition(input).errors).toEqual([]);
  });
});

describe('parses node definition', () => {
  it('reports unknown type as one error', () => {
    expect(messagesOfNode({ id: 'n1', type: 'loop', name: 'Loop' })).toEqual([
      'nodes[0].type: Choose one of agent, review, compose, switch, end, plugin.',
    ]);
  });

  it('rejects script and notify as node types', () => {
    for (const type of ['script', 'notify']) {
      expect(messagesOfNode({ id: 'n1', type, name: 'Report' })).toEqual([
        'nodes[0].type: Choose one of agent, review, compose, switch, end, plugin.',
      ]);
    }
  });

  it('returns an error for missing type', () => {
    expect(messagesOfNode({ id: 'n1', name: 'Review', prompt: '…' })).toEqual([
      'nodes[0].type: This field is required.',
    ]);
  });

  it('rejects if not an object', () => {
    expect(messagesOfNode(null)).toEqual(['nodes[0]: Expected an object.']);
  });

  it('keeps id name agent model prompt for agent node', () => {
    expect(messagesOfNode({ type: 'agent' })).toEqual([
      'nodes[0].id: This field is required.',
      'nodes[0].name: This field is required.',
      'nodes[0].agent: Select an agent.',
      'nodes[0].model: Select a model.',
      'nodes[0].prompt: Expected text (string) or a string template { "template": "…" }.',
    ]);
  });

  it.each(['', '  ', 'default'])(
    'rejects auto or empty model %j for both node and list',
    (model) => {
      const input = example();
      Object.assign(input.nodes[0]!, { model });
      Object.assign(input.triggers[0]!, {
        from: { agent: { agent: 'claude', model, prompt: 'List' } },
      });
      const { errors } = parseDefinition(input);
      expect(errors.map((e) => e.path)).toEqual([
        ['from', 'agent', 'model'],
        ['model'],
      ]);
    },
  );

  it('keeps id name use for plugin node', () => {
    expect(messagesOfNode({ type: 'plugin' })).toEqual([
      'nodes[0].id: This field is required.',
      'nodes[0].name: This field is required.',
      'nodes[0].use: This field is required.',
    ]);
  });

  it('keeps optional plugin profile input confirmation for plugin node', () => {
    const node = {
      id: 'n1',
      type: 'plugin',
      name: 'Report',
      use: 'chef-core/notify',
    };

    expect(messagesOfNode(node)).toEqual([]);
    expect(
      messagesOfNode({
        ...node,
        profile: 'profile_1',
        inputs: { title: { value: 'Done' } },
      }),
    ).toEqual([]);
    expect(messagesOfNode({ ...node, profile: 3 })).toEqual([
      'nodes[0].profile: Expected a string.',
    ]);
  });

  it.each([
    'telegram',
    'telegram/',
    '/send',
    'a/b/c',
    '../send',
    'tele gram/send',
  ])('rejects use %j that is not in {plugin ID}/{name} format', (use) => {
    expect(
      messagesOfNode({ id: 'n1', type: 'plugin', name: 'Report', use }),
    ).toEqual([
      'nodes[0].use: Use {plugin ID}/{name}. Each part may contain only ASCII letters, digits, underscores and hyphens.',
    ]);
  });

  it('keeps left op right for condition node', () => {
    expect(
      messagesOfNode({ id: 'n1', type: 'switch', name: 'Condition' }),
    ).toEqual([
      'nodes[0].left: This field is required.',
      'nodes[0].cases: This field is required.',
    ]);
  });

  it('treats items for other node types as unknown', () => {
    expect(
      messagesOfNode({
        id: 'n1',
        type: 'plugin',
        name: 'Report',
        use: 'telegram/send-message',
        prompt: '…',
      }),
    ).toEqual(['nodes[0].prompt: Unknown field.']);
  });

  it.each(['n 1', 'n.1', '노드', ''])(
    'rejects ID %j containing invalid characters',
    (id) => {
      expect(
        messagesOfNode({
          id,
          type: 'agent',
          name: 'Review',
          agent: 'claude',
          model: 'sonnet',
          prompt: '…',
        }),
      ).toEqual([
        'nodes[0].id: Use only ASCII letters, digits, underscores and hyphens.',
      ]);
    },
  );

  it('accepts twelve condition operators', () => {
    const node = { id: 'n1', type: 'switch', name: 'Condition', left: 'n0' };

    expect(
      messagesOfNode({
        ...node,
        cases: [{ id: 'c', op: 'matches', value: 1 }],
      }),
    ).toEqual([
      'nodes[0].cases[0].op: Choose one of eq, ne, contains, not-contains, starts-with, ends-with, gt, gte, lt, lte, empty, not-empty.',
    ]);
    for (const op of [
      'eq',
      'ne',
      'contains',
      'not-contains',
      'starts-with',
      'ends-with',
      'gt',
      'gte',
      'lt',
      'lte',
    ]) {
      expect(
        messagesOfNode({ ...node, cases: [{ id: 'c', op, value: 1 }] }),
      ).toEqual([]);
    }
  });

  it('allows omitting the comparison value only for empty and not-empty', () => {
    const node = {
      id: 'n1',
      type: 'switch',
      name: 'Condition',
      left: 'n0.x',
    };

    for (const op of ['empty', 'not-empty']) {
      expect(messagesOfNode({ ...node, cases: [{ id: 'c', op }] })).toEqual([]);
      expect(
        messagesOfNode({ ...node, cases: [{ id: 'c', op, value: '' }] }),
      ).toEqual([
        'nodes[0].cases[0].value: Omit this field for empty and not-empty operators.',
      ]);
    }
    for (const op of ['eq', 'contains', 'starts-with', 'gt']) {
      expect(messagesOfNode({ ...node, cases: [{ id: 'c', op }] })).toEqual([
        'nodes[0].cases[0].value: This field is required.',
      ]);
    }
  });

  it.each([null, 0, 'me', ['a'], { a: 1 }])(
    'accepts %j as comparison value for condition',
    (right) => {
      expect(
        messagesOfNode({
          id: 'n1',
          type: 'switch',
          name: 'Condition',
          left: 'n0.author',
          cases: [{ id: 'c', op: 'eq', value: right }],
        }),
      ).toEqual([]);
    },
  );

  it('accepts reference, fixed value, and string template for plugin node input mapping', () => {
    expect(
      messagesOfNode({
        id: 'n1',
        type: 'plugin',
        name: 'Report',
        use: 'telegram/send-message',
        inputs: {
          ref: 'n0.summary',
          literal: { value: { any: ['json'] } },
          template: { template: 'Result: {{n0.summary}}' },
          number: 3,
          empty: {},
          extra: { value: 1, note: 'Memo' },
          notText: { template: 3 },
          both: { value: 1, template: '{{n0}}' },
        },
      }),
    ).toEqual([
      'nodes[0].inputs.number: Expected a reference (string), a literal value { "value": … } or a string template { "template": "…" }.',
      'nodes[0].inputs.empty: Specify exactly one of value, template.',
      'nodes[0].inputs.extra.note: Unknown field.',
      'nodes[0].inputs.notText.template: Expected a string.',
      'nodes[0].inputs.both.template: Unknown field.',
    ]);
  });

  it('accepts text or string template for agent node prompt', () => {
    const agent = (prompt: unknown) => ({
      id: 'n1',
      type: 'agent',
      name: 'Review',
      agent: 'claude',
      model: 'sonnet',
      prompt,
    });
    expect(messagesOfNode(agent('Literal {{n0.url}}'))).toEqual([]);
    expect(messagesOfNode(agent({ template: 'Visit {{n0.url}}' }))).toEqual([]);
    const definition = { ...example(), nodes: [agent({ template: '…' })] };
    expect(parseDefinition(definition).definition).toBe(definition);
  });

  it('identifies invalid prompt shape if not text or string template for agent node', () => {
    const prompt = (value: unknown) =>
      messagesOfNode({
        id: 'n1',
        type: 'agent',
        name: 'Review',
        agent: 'claude',
        model: 'sonnet',
        prompt: value,
      });
    expect(prompt(3)).toEqual([
      'nodes[0].prompt: Expected text (string) or a string template { "template": "…" }.',
    ]);
    expect(prompt(null)).toEqual([
      'nodes[0].prompt: Expected text (string) or a string template { "template": "…" }.',
    ]);
    expect(prompt({})).toEqual([
      'nodes[0].prompt.template: This field is required.',
    ]);
    expect(prompt({ template: 3 })).toEqual([
      'nodes[0].prompt.template: Expected a string.',
    ]);
    // Fixed values and references are available only in plugin inputs
    expect(prompt({ value: 'text' })).toEqual([
      'nodes[0].prompt.template: This field is required.',
      'nodes[0].prompt.value: Unknown field.',
    ]);
    expect(prompt({ template: '…', note: 'Memo' })).toEqual([
      'nodes[0].prompt.note: Unknown field.',
    ]);
  });

  it('does not allow string template in list-generating agent prompt', () => {
    expect(
      parseDefinition({
        ...example(),
        triggers: [
          {
            id: 't1',
            on: 'list',
            from: {
              agent: {
                agent: 'claude',
                model: 'sonnet',
                prompt: { template: '{{input}}' },
              },
            },
          },
        ],
      }).errors.map((issue) => issue.message),
    ).toEqual(['triggers[0].from.agent.prompt: Expected a string.']);
  });

  it('does not allow string template as comparison value for condition node', () => {
    expect(
      messagesOfNode({
        id: 'n1',
        type: 'switch',
        name: 'Condition',
        left: { template: '{{n0}}' },
        cases: [{ id: 'c', op: 'eq', value: 1 }],
      }),
    ).toEqual(['nodes[0].left: Expected a string.']);
  });

  it('can have no UI, or if present, x and y must be numbers', () => {
    const node = {
      id: 'n1',
      type: 'agent',
      name: 'Review',
      agent: 'claude',
      model: 'sonnet',
      prompt: '…',
    };

    expect(messagesOfNode({ ...node, ui: { x: 10, y: -4.5 } })).toEqual([]);
    expect(messagesOfNode({ ...node, ui: { x: '10' } })).toEqual([
      'nodes[0].ui.y: This field is required.',
      'nodes[0].ui.x: Expected a number.',
    ]);
  });

  it('task ui keeps icon and start block position selection', () => {
    const messages = (ui: unknown) =>
      parseDefinition({ ...example(), ui }).errors.map(
        (issue) => issue.message,
      );
    const input = {
      ...example(),
      ui: {
        icon: { name: 'workflow', color: 'grey' },
        start: { x: -360, y: 12.5 },
      },
    };

    expect(parseDefinition(input)).toEqual({ definition: input, errors: [] });
    expect(messages({})).toEqual(['ui.icon: This field is required.']);
    expect(messages({ icon: { name: 'unknown', color: 'purple' } })).toEqual([
      expect.stringContaining('ui.icon.name: Choose one of'),
      expect.stringContaining('ui.icon.color: Choose one of'),
    ]);
    expect(
      messages({ icon: { name: 'git-pull-request', color: 'violet' } }),
    ).toEqual([]);
    expect(messages({ icon: { name: 'bot' } })).toEqual([
      'ui.icon.color: This field is required.',
    ]);
    expect(messages({ icon: { name: '', color: 'violet' } })).toHaveLength(1);
    expect(messages({ ...example().ui, start: { x: 1 } })).toEqual([
      'ui.start.y: This field is required.',
    ]);
    expect(
      messages({ ...example().ui, start: { x: 'a', y: 0 }, zoom: 1 }),
    ).toEqual(['ui.zoom: Unknown field.', 'ui.start.x: Expected a number.']);
  });

  it('new session keeps unable to add continue item', () => {
    const node = {
      id: 'n1',
      type: 'agent',
      name: 'Review',
      agent: 'claude',
      model: 'sonnet',
      prompt: '…',
    };

    expect(
      messagesOfNode({ ...node, session: { mode: 'new', from: 'n0' } }),
    ).toEqual(['nodes[0].session.from: Unknown field.']);
  });

  it('continue keeps target as required and compact as optional', () => {
    const node = {
      id: 'n1',
      type: 'agent',
      name: 'Review',
      agent: 'claude',
      model: 'sonnet',
      prompt: '…',
    };

    expect(messagesOfNode({ ...node, session: { mode: 'continue' } })).toEqual([
      'nodes[0].session.from: Select a node to reuse its session.',
    ]);
    expect(
      messagesOfNode({
        ...node,
        session: { mode: 'continue', from: 'n0', compact: 'yes' },
      }),
    ).toEqual(['nodes[0].session.compact: Expected true or false.']);
  });

  it('session mode keeps new or continue only', () => {
    const node = {
      id: 'n1',
      type: 'agent',
      name: 'Review',
      agent: 'claude',
      model: 'sonnet',
      prompt: '…',
    };

    expect(messagesOfNode({ ...node, session: { mode: 'resume' } })).toEqual([
      'nodes[0].session.mode: Choose one of new, continue.',
    ]);
    expect(messagesOfNode({ ...node, session: {} })).toEqual([
      'nodes[0].session.mode: This field is required.',
    ]);
  });
});

/** Issues with the definition of the politeness trigger reduced to a single `trigger` */
function messagesOfTrigger(trigger: unknown): string[] {
  return parseDefinition({ ...example(), triggers: [trigger] }).errors.map(
    (issue) => issue.message,
  );
}

describe('parseDefinition: triggers', () => {
  it('directly inputs, CLI, cron, and list source inputs are accepted', () => {
    const { errors } = parseDefinition({
      ...example(),
      triggers: [
        { id: 't1', on: 'manual' },
        { id: 't2', on: 'cli', name: 'External call' },
        {
          id: 't3',
          on: 'cron',
          cron: '0 9 * * 1-5',
          input: { value: { pr: '…' } },
        },
        {
          id: 't4',
          on: 'list',
          from: {
            use: 'jira/my-issues',
            profile: 'profile_1',
            params: { project: 'PAY' },
          },
          inputs: { issue: 'item.key' },
        },
        {
          id: 't5',
          on: 'cron',
          cron: '*/5 * * * *',
          each: 'new',
          from: { use: 'bitbucket/review-requests', profile: 'profile_2' },
          inputs: { pr: 'item.url' },
        },
        {
          id: 't6',
          on: 'list',
          name: 'My PRs',
          from: {
            agent: {
              agent: 'claude',
              model: 'claude-sonnet-5-5',
              permission: 'auto',
              prompt: 'Find PRs waiting for review',
            },
          },
          input: 'item',
        },
        {
          id: 't7',
          on: 'cron',
          cron: '0 9 * * *',
          each: 'all',
          from: { values: ['web', 'api', 3, { repo: 'docs' }] },
        },
      ],
    });

    expect(errors).toEqual([]);
  });

  it('no trigger needed keeps valid format', () => {
    expect(parseDefinition({ ...example(), triggers: [] }).errors).toEqual([]);
  });

  it('start method keeps required and manual, list, cron, cli only', () => {
    expect(messagesOfTrigger({ id: 't1' })).toEqual([
      'triggers[0].on: This field is required.',
    ]);
    expect(messagesOfTrigger({ id: 't1', on: 'webhook' })).toEqual([
      'triggers[0].on: Choose one of manual, list, cron, cli.',
    ]);
  });

  it('rejects `type` and `source` in place of `on` and `from`', () => {
    expect(messagesOfTrigger({ id: 't1', type: 'manual' })).toEqual([
      'triggers[0].on: This field is required.',
      'triggers[0].type: Unknown field.',
    ]);
    expect(
      messagesOfTrigger({
        id: 't1',
        on: 'manual',
        source: { type: 'agent', prompt: '…' },
      }),
    ).toEqual(['triggers[0].source: Unknown field.']);
  });

  it('id keeps required and valid character set', () => {
    expect(messagesOfTrigger({ on: 'manual' })).toEqual([
      'triggers[0].id: This field is required.',
    ]);
    expect(messagesOfTrigger({ id: 't/1', on: 'cli' })).toEqual([
      'triggers[0].id: Use only ASCII letters, digits, underscores and hyphens.',
    ]);
  });

  it('keeps cron expression as a string and checks trigger against start method', () => {
    expect(messagesOfTrigger({ id: 't1', on: 'cron', cron: 9 })).toEqual([
      'triggers[0].cron: Expected a string.',
    ]);
    expect(messagesOfTrigger({ id: 't1', on: 'cron' })).toEqual([]);
    expect(
      messagesOfTrigger({ id: 't1', on: 'manual', cron: '* * * * *' }),
    ).toEqual([]);
  });

  it('accepts only new or all', () => {
    expect(
      messagesOfTrigger({
        id: 't1',
        on: 'cron',
        cron: '* * * * *',
        from: { values: [1] },
        each: 'first',
      }),
    ).toEqual(['triggers[0].each: Choose one of new, all.']);
  });

  it('accepts only references or fixed values, not string templates', () => {
    expect(
      messagesOfTrigger({
        id: 't1',
        on: 'list',
        from: { values: [1] },
        input: 3,
        inputs: {
          pr: 'item.url',
          repo: { value: 'web' },
          bad: {},
          title: { template: '{{item.key}}' },
        },
      }),
    ).toEqual([
      'triggers[0].input: Expected a reference (string) or a literal value { "value": … }.',
      'triggers[0].inputs.bad.value: This field is required.',
      'triggers[0].inputs.title.value: This field is required.',
      'triggers[0].inputs.title.template: Unknown field.',
    ]);
  });

  describe('lists source', () => {
    const fromOf = (from: unknown) =>
      messagesOfTrigger({ id: 't1', on: 'list', from });

    it('must specify one of values, use, or agent', () => {
      for (const from of [{}, { prompt: '…' }]) {
        expect(fromOf(from)).toEqual([
          'triggers[0].from: Specify exactly one of values, use, agent.',
        ]);
      }
    });

    it('selecting more than one results in an item not present in the first choice', () => {
      expect(fromOf({ values: [1], use: 'jira/my-issues' })).toEqual([
        'triggers[0].from.use: Unknown field.',
      ]);
      expect(fromOf({ use: 'jira/my-issues', agent: { prompt: '…' } })).toEqual(
        ['triggers[0].from.agent: Unknown field.'],
      );
    });

    it.each([null, 3, 'jira/my-issues', []])(
      'does not accept %j as an object',
      (from) => {
        expect(fromOf(from)).toEqual(['triggers[0].from: Expected an object.']);
      },
    );

    it('accepts any array of JSON values, emptiness is checked by trigger', () => {
      expect(fromOf({ values: [] })).toEqual([]);
      expect(fromOf({ values: [null, 'a', 1, [2], { b: 3 }] })).toEqual([]);
      expect(fromOf({ values: 'a,b' })).toEqual([
        'triggers[0].from.values: Expected an array.',
      ]);
    });

    it('points to {plugin ID}/{name} and settings are an object', () => {
      expect(fromOf({ use: 'jira' })).toEqual([
        'triggers[0].from.use: Use {plugin ID}/{name}. Each part may contain only ASCII letters, digits, underscores and hyphens.',
      ]);
      expect(
        fromOf({ use: 'jira/my-issues', profile: 1, params: ['PAY'] }),
      ).toEqual([
        'triggers[0].from.profile: Expected a string.',
        'triggers[0].from.params: Expected an object.',
      ]);
    });

    it('list fetched by agent requires agent model and prompt', () => {
      expect(fromOf({ agent: {} })).toEqual([
        'triggers[0].from.agent.agent: Select an agent.',
        'triggers[0].from.agent.model: Select a model.',
        'triggers[0].from.agent.prompt: This field is required.',
      ]);
      expect(fromOf({ agent: { prompt: '…' } })).toEqual([
        'triggers[0].from.agent.agent: Select an agent.',
        'triggers[0].from.agent.model: Select a model.',
      ]);
      expect(
        fromOf({
          agent: { agent: 'claude', model: 'sonnet', prompt: '…', source: 'x' },
        }),
      ).toEqual(['triggers[0].from.agent.source: Unknown field.']);
    });
  });
});

describe('returns JSON Schema from definition', () => {
  it('rejects if workflow input schema is not an object', () => {
    const { errors } = parseDefinition({ ...example(), input: 'string' });

    expect(errors.map((issue) => issue.message)).toEqual([
      'input: Expected an object.',
    ]);
  });

  it('rejects if workflow input schema is invalid JSON Schema', () => {
    const { definition, errors } = parseDefinition({
      ...example(),
      input: { type: 'strng' },
    });

    expect(definition).toBeNull();
    expect(errors).toHaveLength(1);
    expect(errors[0]).toMatchObject({ code: 'schema-invalid' });
    expect(errors[0]?.message).toMatch(/^input: Invalid JSON Schema \(.+\)\.$/);
  });

  it('rejects if agent node output schema is invalid JSON Schema', () => {
    const input = example();
    input.nodes[0] = {
      id: 'n1',
      type: 'agent',
      name: 'Review',
      agent: 'claude',
      model: 'sonnet',
      prompt: '…',
      output: { type: 'object', properties: { mine: { type: 'bool' } } },
    } as never;

    const { definition, errors } = parseDefinition(input);

    expect(definition).toBeNull();
    expect(errors).toHaveLength(1);
    expect(errors[0]).toMatchObject({ code: 'schema-invalid', node: 'n1' });
    expect(errors[0]?.message).toMatch(
      /^nodes\[0\]\.output: Invalid JSON Schema \(.+\)\.$/,
    );
  });
});

describe('identifies problematic locations', () => {
  it('preserves JSON pointer escapes and dots in input names', () => {
    const input = example();
    const key = 'value /~1.a: warning';
    input.nodes[3] = { ...input.nodes[3], inputs: { [key]: 42 } } as never;
    expect(parseDefinition(input).errors).toContainEqual(
      expect.objectContaining({ node: 'n4', path: ['inputs', key] }),
    );
  });
  it('attaches node ID to node-level issues', () => {
    const input = example();
    input.nodes[2] = {
      id: 'n3',
      type: 'agent',
      name: 'Fix',
      agent: 'claude',
      model: 'sonnet',
    } as never;

    expect(parseDefinition(input).errors).toEqual([
      {
        path: ['prompt'],
        code: 'field-prompt',
        message:
          'nodes[2].prompt: Expected text (string) or a string template { "template": "…" }.',
        node: 'n3',
      },
    ]);
  });

  it('attaches trigger ID to trigger-level issues', () => {
    const input = example();
    input.triggers[1] = {
      id: 't2',
      on: 'cron',
      cron: '0 9 * * *',
      from: { agent: { agent: 'claude', model: 'opus' } },
    } as never;

    expect(parseDefinition(input).errors).toEqual([
      {
        path: ['from', 'agent', 'prompt'],
        code: 'field-required',
        params: { field: 'prompt' },
        message: 'triggers[1].from.agent.prompt: This field is required.',
        trigger: 't2',
      },
    ]);
  });

  it('does not attach ID to node issues when node ID is unreadable', () => {
    const { errors } = parseDefinition({
      ...example(),
      nodes: [
        null,
        {
          id: 3,
          type: 'agent',
          name: 'Review',
          agent: 'claude',
          model: 'sonnet',
          prompt: '…',
        },
      ],
    });

    expect(errors).toEqual([
      {
        path: ['nodes', '0'],
        code: 'field-type',
        params: { field: '0', type: 'object' },
        message: 'nodes[0]: Expected an object.',
      },
      {
        path: ['nodes', '1', 'id'],
        code: 'field-type',
        params: { field: 'id', type: 'string' },
        message: 'nodes[1].id: Expected a string.',
      },
    ]);
  });
});

it('identifies selection fields from their declared schema independent of their position or name', () => {
  const base = example();
  const errors = parseDefinition({
    ...base,
    nodes: [
      {
        ...base.nodes[0],
        agent: '',
        model: 'default',
        session: { mode: 'continue', from: '' },
      },
      { ...base.nodes[3], inputs: { model: 123, agent: 42 } },
    ],
    triggers: [
      {
        id: 'daily',
        on: 'list',
        from: { agent: { agent: '', model: '', prompt: 'List' } },
      },
    ],
  }).errors;
  expect(errors.map(({ code, path }) => [code, path])).toEqual([
    ['select-agent', ['from', 'agent', 'agent']],
    ['select-model', ['from', 'agent', 'model']],
    ['select-agent', ['agent']],
    ['select-model', ['model']],
    ['select-session', ['session', 'from']],
    ['field-node-binding', ['inputs', 'model']],
    ['field-node-binding', ['inputs', 'agent']],
  ]);
});
