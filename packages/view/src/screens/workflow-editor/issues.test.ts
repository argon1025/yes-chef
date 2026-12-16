import type { Issue } from '@yes-chef/core/api';
import { describe, expect, it } from 'vitest';
import { agent, condition, definitionOf, plugin } from '../../graph/fixtures';
import { at, locateIssues, marksOf, onBlock } from '../../workflow';

const definition = definitionOf({
  nodes: [
    agent('n1'),
    plugin('s', { use: 'telegram/send-message' }),
    plugin('m'),
    condition('c'),
  ],
  triggers: [
    { id: 't1', on: 'manual' },
    { id: 'daily', on: 'cron', cron: 'x' },
  ],
});

const locate = (issue: Issue) =>
  locateIssues({ errors: [issue], warnings: [] }, definition)[0];

describe('locateIssues', () => {
  it('ignores dots colons and conjunctions in input names and message language', () => {
    const issue = {
      code: 'ref-no-result',
      message: 'No result for this reference',
      node: 's',
    };
    const name = 'title: a.b의 값';
    expect(locate({ ...issue, path: ['inputs', name] })?.field).toBe(
      `inputs.${name}`,
    );
    expect(
      locate({ ...issue, message: 'inputs.chat의 참조' }),
    ).not.toHaveProperty('field');
    expect(locate({ ...issue, code: 'constructor' })).not.toHaveProperty(
      'field',
    );
  });
  it('points to edges with paths and list agent fields', () => {
    const issue = { code: 'shape', message: 'invalid' };
    const def = { ...definition, edges: [{ from: 'n1', to: 's' }] };
    const errors = [
      { ...issue, path: ['edges', '0', 'to'] },
      { ...issue, path: ['triggers', '1', 'from', 'agent', 'agent'] },
    ];
    const items = locateIssues({ errors, warnings: [] }, def);
    expect(items[0]).toMatchObject({ node: 'n1' });
    expect(items[0]).not.toHaveProperty('field');
    expect(items[1]).toMatchObject({ trigger: 'daily', field: 'from.agent' });
  });
  it('links mandatory secret warning to node and list source profile selectors', () => {
    const issue = { code: 'PROFILE_SECRET_MISSING', message: '…' };
    const warnings = [
      { ...issue, node: 's', path: ['profile'] },
      { ...issue, trigger: 'daily', path: ['from', 'profile'] },
    ];
    const items = locateIssues({ warnings, errors: [] }, definition);
    expect(items).toMatchObject([
      { node: 's', severity: 'warning', field: 'profile' },
      { trigger: 'daily', severity: 'warning', field: 'from.profile' },
    ]);
  });
  it.each([
    { node: 'n1', path: ['agent'], field: 'agent' },
    { node: 'n1', path: ['session', 'from'], field: 'session' },
    { node: 's', path: ['use'], field: 'use' },
    { node: 's', path: ['profile'], field: 'profile' },
  ])(
    'locates $field on $node without knowing the error code',
    ({ node, path, field }) => {
      expect(
        locate({ code: 'new-rule', message: 'New rule', node, path }),
      ).toMatchObject({ node, field, severity: 'error' });
    },
  );

  it('does not invent an input field from a known code when the issue concerns the whole node', () => {
    expect(
      locate({ code: 'unknown-agent', message: 'Unavailable.', node: 'n1' }),
    ).not.toHaveProperty('field');
  });

  it('uses the plugin field title without changing the shared issue or its lookup path', () => {
    const issue = {
      node: 's',
      code: 'plugin-input-missing',
      message: 'Required.',
      params: { field: 'topic' },
      path: ['inputs', 'topic'],
    };
    const items = locateIssues(
      { errors: [], warnings: [issue] },
      definition,
      (use) =>
        use === 'telegram/send-message'
          ? { properties: { topic: { title: '메시지 제목' } } }
          : undefined,
    );
    expect(items[0]).toMatchObject({
      field: 'inputs.topic',
      issue: { params: { field: '메시지 제목' } },
    });
    expect(issue.params.field).toBe('topic');
  });

  it('links plugin node input issues to the input name of the path', () => {
    expect(
      locate({
        path: ['inputs', 'chatId'],
        code: 'plugin-input-missing',
        message: 'Missing required input for telegram/send-message: chatId',
        node: 's',
      }),
    ).toMatchObject({ node: 's', field: 'inputs.chatId' });
    expect(
      locate({
        path: ['inputs', 'chat'],
        code: 'plugin-input-unknown',
        message:
          'Unknown property in the telegram/send-message input schema: chat',
        node: 's',
      }),
    ).toMatchObject({ node: 's', field: 'inputs.chat' });
  });

  it('links reference issues to the path of the issue', () => {
    expect(
      locate({
        path: ['inputs', 'title'],
        code: 'ref-unknown-node',
        message: 'inputs.title — The referenced node does not exist: x',
        node: 'm',
      }),
    ).toMatchObject({ node: 'm', field: 'inputs.title' });
    expect(
      locate({
        path: ['left'],
        code: 'ref-syntax',
        message: 'Invalid reference "" in left. Use n1 or n1.summary.',
        node: 'c',
      }),
    ).toMatchObject({ node: 'c', field: 'left' });
  });

  it('links string template prompt reference issues to the prompt', () => {
    expect(
      locate({
        path: ['prompt'],
        code: 'ref-maybe-missing',
        message: 'prompt — Some paths skip the referenced node: Summary.url',
        node: 'n1',
      }),
    ).toMatchObject({ node: 'n1', field: 'prompt' });
    expect(
      locate({
        path: ['prompt'],
        code: 'ref-syntax',
        message: 'Invalid reference "{{}}" in prompt.',
        node: 'n1',
      }),
    ).toMatchObject({ node: 'n1', field: 'prompt' });
  });

  it('attaches node ID issues to the node without input field', () => {
    const duplicate = locate({
      code: 'duplicate-id',
      message: 'Multiple nodes share ID s: Report, Notify',
      node: 's',
    });
    expect(duplicate).toMatchObject({ node: 's' });
    expect(duplicate).not.toHaveProperty('field');
    const reserved = locateIssues(
      {
        errors: [
          {
            code: 'reserved-id',
            message:
              'The name input is reserved for trigger input and cannot be a node ID.',
            node: 'input',
          },
        ],
        warnings: [],
      },
      definitionOf({ nodes: [agent('input')] }),
    )[0];
    expect(reserved).toMatchObject({ node: 'input' });
    expect(reserved).not.toHaveProperty('field');
    // Since the trigger ID has no input field, it is attached to the trigger card.
    const trigger = locate({
      code: 'duplicate-id',
      message: 'Multiple triggers share ID t1.',
      trigger: 't1',
    });
    expect(trigger).toMatchObject({ trigger: 't1' });
    expect(trigger).not.toHaveProperty('field');
  });

  describe('locates input fields independently of the displayed node name', () => {
    const named = definitionOf({
      nodes: [
        agent('agent_k3f9x2ab', { name: 'Review result' }),
        condition('cond_1', { name: 'Is it mine' }),
        plugin('plugin_a1b2c3d4', {
          name: 'Report',
          use: 'telegram/send-message',
          inputs: {
            text: { template: 'Result: {{cond_1}}' },
            '제목의 텍스트': 'agent_k3f9x2ab.summary',
            count: { template: '{{agent_k3f9x2ab}}개' },
          },
        }),
      ],
    });
    const find = (issue: Issue) =>
      locateIssues({ errors: [issue], warnings: [] }, named)[0];

    it('ref-no-result matches input regardless of message language', () => {
      expect(
        find({
          path: ['inputs', 'text'],
          code: 'ref-no-result',
          message:
            'inputs.text — The referenced node produces no result: Is it mine',
          node: 'plugin_a1b2c3d4',
        }),
      ).toMatchObject({ node: 'plugin_a1b2c3d4', field: 'inputs.text' });
      expect(
        find({
          path: ['left'],
          code: 'ref-no-result',
          message:
            'left — The referenced node produces no result: Report.messageId',
          node: 'cond_1',
        }),
      ).toMatchObject({ node: 'cond_1', field: 'left' });
    });

    it('uses the issue path even if a node name contains a Korean particle or a colon', () => {
      expect(
        find({
          path: ['inputs', 'text'],
          code: 'ref-unknown-property',
          message:
            'inputs.text — The referenced property is missing from the output schema: Review result.summary',
          node: 'plugin_a1b2c3d4',
        }),
      ).toMatchObject({ field: 'inputs.text' });
      expect(
        find({
          path: ['left'],
          code: 'ref-never-before',
          message:
            'left — The referenced node cannot run before this node: Report: Done',
          node: 'cond_1',
        }),
      ).toMatchObject({ field: 'left' });
    });

    it('resolves an input name containing spaces or a Korean particle', () => {
      expect(
        find({
          path: ['inputs', '제목의 텍스트'],
          code: 'ref-unknown-node',
          message: 'Unknown reference in inputs.제목의 텍스트: ghost',
          node: 'plugin_a1b2c3d4',
        }),
      ).toMatchObject({ field: 'inputs.제목의 텍스트' });
    });

    it('template-not-text matches input by path input name', () => {
      expect(
        find({
          path: ['inputs', 'count'],
          code: 'template-not-text',
          message:
            'Input count of telegram/send-message expects number and cannot accept a text template.',
          node: 'plugin_a1b2c3d4',
        }),
      ).toMatchObject({
        node: 'plugin_a1b2c3d4',
        field: 'inputs.count',
        severity: 'error',
      });
      expect(
        find({
          path: ['inputs', 'count'],
          code: 'template-not-text',
          message:
            'Input count of telegram/send-message expects integer or null and cannot accept a text template.',
          node: 'plugin_a1b2c3d4',
        }),
      ).toMatchObject({ field: 'inputs.count' });
    });

    it('malformed composite placeholder (ref-syntax) also matches input', () => {
      expect(
        find({
          path: ['inputs', 'text'],
          code: 'ref-syntax',
          message: 'Invalid reference "{{ }}" in inputs.text.',
          node: 'plugin_a1b2c3d4',
        }),
      ).toMatchObject({ field: 'inputs.text' });
    });
  });

  it('format issues find input field in node trigger or workflow', () => {
    expect(
      locate({
        path: ['use'],
        code: 'shape',
        message: 'nodes[1].use: Use {plugin ID}/{name}.',
        node: 's',
      }),
    ).toMatchObject({ node: 's', field: 'use' });
    expect(
      locate({
        path: ['nodes', '2', 'inputs', 'title'],
        code: 'shape',
        message: 'nodes[2].inputs.title: This field is required.',
      }),
    ).toMatchObject({ node: 'm', field: 'inputs.title' });
    expect(
      locate({
        path: ['output'],
        code: 'shape',
        message: 'nodes[0].output: Invalid JSON Schema (…).',
        node: 'n1',
      }),
    ).toMatchObject({ node: 'n1', field: 'output' });
    expect(
      locate({
        path: ['prompt', 'template'],
        code: 'shape',
        message: 'nodes[0].prompt.template: Expected a string.',
        node: 'n1',
      }),
    ).toMatchObject({ node: 'n1', field: 'prompt' });
    expect(
      locate({
        path: ['from', 'agent', 'prompt'],
        code: 'shape',
        message: 'triggers[1].from.agent.prompt: This field is required.',
        trigger: 'daily',
      }),
    ).toMatchObject({ trigger: 'daily', field: 'from.agent.prompt' });
    expect(
      locate({
        path: ['from', 'params', 'chatId'],
        code: 'shape',
        message: 'triggers[1].from.params.chatId: Expected a string.',
        trigger: 'daily',
      }),
    ).toMatchObject({ trigger: 'daily', field: 'from.params' });
    expect(
      locate({
        path: ['from'],
        code: 'shape',
        message: 'triggers[1].from: Specify exactly one of values, use, agent.',
        trigger: 'daily',
      }),
    ).toMatchObject({ trigger: 'daily', field: 'from' });
    expect(
      locate({
        path: ['input'],
        code: 'shape',
        message: 'input: Invalid JSON Schema (…).',
      }),
    ).toEqual({
      issue: expect.anything(),
      severity: 'error',
      field: 'input',
    });
  });

  it.each([
    { path: ['cron'], field: 'cron' },
    { path: ['input'], field: 'input' },
    { path: ['from', 'agent', 'agent'], field: 'from.agent' },
    { path: ['from', 'agent', 'model'], field: 'from.agent.model' },
    { path: ['from', 'values'], field: 'from.values' },
    { path: ['from', 'use'], field: 'from.use' },
    { path: ['from', 'params'], field: 'from.params' },
    { path: ['from', 'profile'], field: 'from.profile' },
  ])('locates trigger $field from the path alone', ({ path, field }) => {
    expect(
      locate({ code: 'new-rule', message: 'New rule', trigger: 'daily', path }),
    ).toMatchObject({ trigger: 'daily', field });
  });

  it('links root issues to a property only if it has a path', () => {
    for (const field of ['start', 'triggers']) {
      expect(
        locate({ code: 'new-rule', message: 'New rule', path: [field] }),
      ).toMatchObject({ field });
    }
    expect(locate({ code: 'cycle', message: 'Cycle.' })).toEqual({
      issue: expect.anything(),
      severity: 'error',
    });
  });

  it('finds input field via path when trigger item connection or invalid item has issue', () => {
    expect(
      locate({
        path: ['each'],
        code: 'trigger-fields',
        message: 'each: Only Cron triggers with lists accept this field.',
        trigger: 'daily',
      }),
    ).toMatchObject({ trigger: 'daily', field: 'each' });
    expect(
      locate({
        path: ['input'],
        code: 'trigger-input-ref',
        message:
          'The reference in input must point to an item. Use item or item.{property} instead of n1.',
        trigger: 'daily',
      }),
    ).toMatchObject({ trigger: 'daily', field: 'input' });
    expect(
      locate({
        path: ['inputs', 'pr'],
        code: 'trigger-input-ref',
        message:
          'The reference in inputs.pr points to a property missing from the output schema of jira/my-issues: item.pr',
        trigger: 'daily',
      }),
    ).toMatchObject({ trigger: 'daily', field: 'inputs.pr' });
    expect(
      locate({
        path: ['inputs', 'repo'],
        code: 'trigger-input-unknown',
        message: 'Unknown property in the workflow input schema: repo',
        trigger: 'daily',
      }),
    ).toMatchObject({ trigger: 'daily', field: 'inputs.repo' });
    expect(
      locate({
        path: ['inputs', 'pr'],
        code: 'trigger-input-missing',
        message: 'Missing required workflow input property: pr',
        trigger: 'daily',
      }),
    ).toMatchObject({ trigger: 'daily', field: 'inputs.pr' });
  });

  it('emits warning after error', () => {
    const located = locateIssues(
      {
        errors: [{ code: 'cycle', message: 'Cycle' }],
        warnings: [{ code: 'unreachable', message: 'Unreachable', node: 'm' }],
      },
      definition,
    );

    expect(located.map((item) => item.severity)).toEqual(['error', 'warning']);
    expect(located[1]).toMatchObject({ node: 'm' });
    expect(located[1]).not.toHaveProperty('field');
  });
});

describe('marksOf', () => {
  it('returns a warning graph for a node with id __proto__', () => {
    const id = '__proto__';
    const located = locateIssues(
      {
        errors: [],
        warnings: [{ code: 'unreachable', node: id, message: '...' }],
      },
      definitionOf({ nodes: [agent(id)] }),
    );
    expect(marksOf(located)[id]).toBe('warning');
  });
  it('keeps the heaviest issue per node and at the start block', () => {
    const located = locateIssues(
      {
        errors: [
          { code: 'unknown-agent', path: ['agent'], message: '…', node: 'n1' },
        ],
        warnings: [
          { code: 'unreachable', message: '…', node: 'n1' },
          { code: 'unreachable', message: '…', node: 'm' },
          { code: 'cron', path: ['cron'], message: '…', trigger: 'daily' },
        ],
      },
      definition,
    );

    expect(marksOf(located)).toEqual({
      n1: 'error',
      m: 'warning',
      '@trigger:daily': 'warning',
    });
  });
});

describe('onBlock', () => {
  const place = (issue: Issue) => onBlock(locate(issue)!);

  it('attaches issues from trigger, no trigger, first node, input schema, and block position to the start block', () => {
    expect(
      place({ code: 'cron', path: ['cron'], message: '…', trigger: 'daily' }),
    ).toBe(true);
    expect(place({ code: 'duplicate-id', message: '…', trigger: 't1' })).toBe(
      true,
    );
    expect(
      place({ code: 'no-trigger', path: ['triggers'], message: '…' }),
    ).toBe(true);
    expect(
      place({ code: 'start-missing', path: ['start'], message: '…' }),
    ).toBe(true);
    expect(
      place({
        path: ['input'],
        code: 'shape',
        message: 'input: Invalid JSON Schema (…).',
      }),
    ).toBe(true);
    expect(
      place({
        path: ['ui', 'start', 'x'],
        code: 'shape',
        message: 'ui.start.x: Expected a number.',
      }),
    ).toBe(true);
  });

  it('keeps node and workflow issues detached from the block', () => {
    expect(place({ code: 'unreachable', message: '…', node: 'm' })).toBe(false);
    expect(
      place({
        path: ['name'],
        code: 'shape',
        message: 'name: Expected a string.',
      }),
    ).toBe(false);
    expect(place({ code: 'cycle', message: '…' })).toBe(false);
  });
});

describe('at', () => {
  it('selects only issues affecting one input field of node, trigger, or workflow', () => {
    const located = locateIssues(
      {
        errors: [
          { code: 'unknown-agent', path: ['agent'], message: 'a', node: 'n1' },
          {
            code: 'session-from',
            path: ['session', 'from'],
            message: 'b',
            node: 'n1',
          },
          { code: 'cron', path: ['cron'], message: 'c', trigger: 'daily' },
          { code: 'start-missing', path: ['start'], message: 'd' },
        ],
        warnings: [],
      },
      definition,
    );

    expect(
      at(located, { node: 'n1' }, 'agent').map((i) => i.issue.message),
    ).toEqual(['a']);
    expect(at(located, { node: 'n1' }).map((i) => i.issue.message)).toEqual([
      'a',
      'b',
    ]);
    expect(at(located, { trigger: 'daily' }, 'cron')).toHaveLength(1);
    expect(at(located, {}, 'start').map((i) => i.issue.message)).toEqual(['d']);
  });
});
