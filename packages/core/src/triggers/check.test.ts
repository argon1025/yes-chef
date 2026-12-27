import { describe, expect, it } from 'vitest';
import type { JsonSchema } from '../json.js';
import type { TriggerDefinition, WorkflowDefinition } from '@yes-chef/workflow';
import type { RuleIssue, ValidateContext } from '../workflow/types.js';
import { checkTrigger } from './index.js';

/**
 * Performs a common check seen regardless of startup method. Cron expressions and fixed inputs are handled by
 * `cron.test.ts`.
 */

const definition = (input?: JsonSchema): WorkflowDefinition => ({
  version: 1,
  ui: { icon: { name: 'workflow', color: 'grey' } },
  name: 'PR review',
  ...(input && { input }),
  triggers: [],
  start: 'n1',
  nodes: [],
  edges: [],
});

/** Input schema requires `pr` and allows selecting the `repo`. */
const prInput: JsonSchema = {
  type: 'object',
  properties: { pr: { type: 'string' }, repo: { type: 'string' } },
  required: ['pr'],
};

const context: ValidateContext = {
  agents: ['claude', 'codex'],
  pluginNodes: [],
  pluginSources: [
    {
      use: 'jira/my-issues',
      profile: 'server',
      params: {
        type: 'object',
        properties: { project: { type: 'string' } },
        required: ['project'],
      },
      output: {
        type: 'object',
        properties: { key: { type: 'string' }, url: { type: 'string' } },
      },
    },
    { use: 'github/stars' },
    { use: 'github/anything', output: { type: 'object' } },
  ],
  profiles: [
    { id: 'profile_jira', plugin: 'jira', type: 'server' },
    { id: 'profile_jira_bot', plugin: 'jira', type: 'bot' },
    { id: 'profile_gh', plugin: 'github', type: 'server' },
    {
      id: 'profile_jira_empty',
      plugin: 'jira',
      type: 'server',
      problem: {
        code: 'PROFILE_SECRET_MISSING',
        message: 'Missing required secrets.',
        params: { name: 'QA', keys: ['token'] },
      },
    },
  ],
  checkCron: () => null,
  checkTrigger: () => [],
};

const cron = { on: 'cron', cron: '*/5 * * * *' } as const;
const jira = {
  use: 'jira/my-issues',
  profile: 'profile_jira',
  params: { project: 'PAY' },
};

const check = (
  trigger: Omit<TriggerDefinition, 'id'>,
  workflow = definition(prInput),
  more: Partial<ValidateContext> = {},
): RuleIssue[] =>
  checkTrigger({ id: 't1', ...trigger }, workflow, { ...context, ...more });

const codes = (issues: RuleIssue[]) =>
  issues.map((issue) => `${issue.level} ${issue.code}`);

describe('excludes invalid options for start method (trigger-fields)', () => {
  const fieldsOf = (trigger: Omit<TriggerDefinition, 'id'>) =>
    check(trigger)
      .filter((issue) => issue.code === 'trigger-fields')
      .map((issue) => {
        expect(issue.level).toBe('error');
        return issue.path?.[0];
      });

  it('allows direct linking of both trigger and cron to input property', () => {
    expect(
      check({ on: 'list', from: jira, inputs: { pr: 'item.url' } }),
    ).toEqual([]);
    expect(
      check({ ...cron, each: 'new', from: jira, inputs: { pr: 'item.url' } }),
    ).toEqual([]);
  });

  it('disallows cron or each in direct triggers', () => {
    expect(
      fieldsOf({ on: 'manual', cron: '* * * * *', each: 'all', from: jira }),
    ).toEqual(['cron', 'from', 'each']);
  });

  it('requires a source on list and rejects one on manual input', () => {
    expect(codes(check({ on: 'list' }))).toContain(
      'error trigger-list-required',
    );
    expect(fieldsOf({ on: 'manual', from: jira })).toEqual(['from']);
  });

  it('accepts input only if list exists in direct triggers', () => {
    expect(fieldsOf({ on: 'manual', input: { value: 'x' } })).toEqual([
      'input',
    ]);
    expect(fieldsOf({ on: 'list', from: jira, input: 'item.url' })).toEqual([]);
  });

  it('accepts no input other than standard input in CLI calls', () => {
    expect(
      fieldsOf({
        on: 'cli',
        cron: '* * * * *',
        from: jira,
        each: 'new',
        input: 'item',
        inputs: { pr: 'item.url' },
      }),
    ).toEqual(['cron', 'from', 'each', 'input', 'inputs']);
  });

  it('does not separately track source connection for listed items in CLI', () => {
    expect(
      codes(check({ on: 'cli', from: { use: 'slack/messages' } })),
    ).toEqual(['error trigger-fields']);
  });

  it('prevents input of each or inputs if no list exists', () => {
    expect(
      fieldsOf({ ...cron, each: 'all', inputs: { pr: { value: 'x' } } }),
    ).toEqual(['each', 'inputs']);
    expect(fieldsOf({ on: 'manual', inputs: { pr: { value: 'x' } } })).toEqual([
      'inputs',
    ]);
  });

  it('returns a fixed value when no list is provided for Cron', () => {
    expect(fieldsOf({ ...cron, input: 'item.url' })).toEqual(['input']);
    expect(fieldsOf({ ...cron, input: { value: { pr: 'x' } } })).toEqual([]);
  });

  it('can use each input, input, or inputs when a list exists', () => {
    expect(
      fieldsOf({ ...cron, each: 'all', from: jira, input: 'item' }),
    ).toEqual([]);
  });

  it('cannot use input and inputs together', () => {
    expect(
      fieldsOf({
        on: 'list',
        from: jira,
        input: 'item.url',
        inputs: { pr: 'item.url' },
      }),
    ).toEqual(['inputs']);
  });
});

describe('list source', () => {
  describe('Fixed lists (fixed-items)', () => {
    it('no error when values exist and do not overlap', () => {
      expect(
        check(
          { on: 'list', from: { values: ['web', 'api', 3] } },
          definition(),
        ),
      ).toEqual([]);
    });

    it('errors when empty', () => {
      expect(check({ on: 'list', from: { values: [] } }, definition())).toEqual(
        [
          {
            level: 'error',
            code: 'fixed-items',
            path: ['from', 'values'],
            message: expect.any(String),
          },
        ],
      );
    });

    it('one error per duplicated ID', () => {
      const issues = check(
        { on: 'list', from: { values: ['a', 1, 'b', 'a', '1', 'a'] } },
        definition(),
      );

      expect(issues).toEqual([
        {
          level: 'error',
          code: 'fixed-items',
          path: ['from', 'values'],
          message: expect.stringMatching(/: "a"$/),
        },
        {
          level: 'error',
          code: 'fixed-items',
          path: ['from', 'values'],
          message: expect.stringMatching(/: "1"$/),
        },
      ]);
    });

    it('empty strings cannot be items', () => {
      expect(
        codes(
          check({ on: 'list', from: { values: ['a', ' '] } }, definition()),
        ),
      ).toEqual(['error fixed-items']);
    });
  });

  describe('data source', () => {
    it('warns when data source is not in loaded plugin and ignores settings plugin profile connection', () => {
      expect(
        check({
          on: 'list',
          from: {
            use: 'slack/messages',
            profile: 'profile_x',
            params: { a: 1 },
          },
          inputs: { pr: 'item.whatever' },
        }),
      ).toEqual([
        {
          level: 'warning',
          code: 'unknown-plugin',
          path: ['from', 'use'],
          params: { use: 'slack/messages' },
          message: expect.stringContaining('slack/messages'),
        },
      ]);
    });

    it('throws error when settings do not match data source params schema', () => {
      expect(
        check({ on: 'list', from: { ...jira, params: { project: 3 } } }),
      ).toEqual([
        {
          level: 'error',
          code: 'trigger-params',
          path: ['from', 'params'],
          params: {
            detail: [
              {
                code: 'value-type',
                message: '/project must be string',
                params: { path: ['project'], types: ['string'] },
              },
            ],
          },
          message: expect.stringContaining('/project'),
        },
      ]);
    });

    it('returns empty object when settings are not provided', () => {
      expect(
        codes(check({ on: 'list', from: { ...jira, params: undefined } })),
      ).toEqual(['error trigger-params']);
    });

    it('ignores settings when data source has no params schema', () => {
      expect(
        check({
          on: 'list',
          from: { use: 'github/stars', params: { a: 1 } },
        }),
      ).toEqual([]);
    });

    it('treats plugin profile settings like node settings', () => {
      const profiled = (profile?: string) =>
        codes(check({ on: 'list', from: { ...jira, profile } }));

      expect(profiled('profile_jira')).toEqual([]);
      expect(profiled(undefined)).toEqual(['warning profile-missing']);
      expect(profiled('profile_gone')).toEqual(['warning profile-missing']);
      expect(profiled('profile_jira_bot')).toEqual(['error profile-mismatch']);
      expect(profiled('profile_gh')).toEqual(['error profile-mismatch']);
      expect(profiled('profile_jira_empty')).toEqual([
        'warning PROFILE_SECRET_MISSING',
      ]);
      expect(
        codes(
          check({
            on: 'list',
            from: { use: 'github/stars', profile: 'profile_gh' },
          }),
        ),
      ).toEqual(['error profile-unused']);
    });
  });

  describe('agent', () => {
    it('reports no issues for an available agent', () => {
      for (const agent of ['claude', 'codex']) {
        expect(
          check({
            on: 'list',
            from: { agent: { agent, model: 'sonnet', prompt: '…' } },
          }),
        ).toEqual([]);
      }
    });

    it('warns when agent is not registered', () => {
      expect(
        check({
          on: 'list',
          from: { agent: { agent: 'gemini', model: 'sonnet', prompt: '…' } },
        }),
      ).toEqual([
        {
          level: 'warning',
          code: 'unknown-agent',
          path: ['from', 'agent', 'agent'],
          params: { agent: 'gemini' },
          message: expect.stringContaining('gemini'),
        },
      ]);
    });
  });
});

describe('connects item to workflow input', () => {
  const agentList = {
    agent: { agent: 'claude', model: 'sonnet', prompt: '…' },
  };

  describe('references (trigger-input-ref)', () => {
    it('returns item and item.{property}, fixed value', () => {
      expect(
        check({
          on: 'list',
          from: agentList,
          inputs: { pr: 'item.url', repo: { value: 'web' } },
        }),
      ).toEqual([]);
      expect(check({ on: 'list', from: agentList, input: 'item' })).toEqual([]);
    });

    it('keeps error when pointing to something other than an item', () => {
      const issues = check({
        on: 'list',
        from: agentList,
        inputs: { pr: 'input.pr', repo: 'n1.repo' },
      });

      expect(issues).toEqual([
        {
          level: 'error',
          path: ['inputs', 'pr'],
          code: 'trigger-input-ref',
          params: { ref: 'input.pr' },
          message: expect.stringMatching(
            /^The reference in inputs\.pr .*instead of input\.pr\.$/,
          ),
        },
        {
          level: 'error',
          path: ['inputs', 'repo'],
          code: 'trigger-input-ref',
          params: { ref: 'n1.repo' },
          message: expect.stringMatching(
            /^The reference in inputs\.repo .*instead of n1\.repo\.$/,
          ),
        },
      ]);
    });

    it('keeps error when reference format is invalid', () => {
      expect(check({ on: 'list', from: agentList, input: 'item.' })).toEqual([
        {
          level: 'error',
          path: ['input'],
          code: 'trigger-input-ref',
          params: { ref: 'item.' },
          message: expect.stringMatching(/^The reference in input .*"item\."/),
        },
      ]);
    });

    it('keeps error when pointing to a property not in data source item format (output)', () => {
      expect(
        check({ on: 'list', from: jira, inputs: { pr: 'item.link' } }),
      ).toEqual([
        {
          level: 'error',
          path: ['inputs', 'pr'],
          code: 'trigger-input-ref',
          params: { ref: 'item.link' },
          message: expect.stringMatching(/jira\/my-issues.*: item\.link$/),
        },
      ]);
    });

    it('skips property validation when the item schema has no property list', () => {
      for (const use of ['github/stars', 'github/anything']) {
        expect(
          check({ on: 'list', from: { use }, inputs: { pr: 'item.link' } }),
        ).toEqual([]);
      }
    });
  });

  describe('checks workflow input schema (trigger-input-unknown, trigger-input-missing)', () => {
    it('keeps error when referencing a name not in input schema', () => {
      expect(
        check({
          on: 'list',
          from: agentList,
          inputs: { pr: 'item.url', branch: 'item.branch' },
        }),
      ).toEqual([
        {
          level: 'error',
          path: ['inputs', 'branch'],
          code: 'trigger-input-unknown',
          params: { field: 'branch' },
          message: expect.stringMatching(/: branch$/),
        },
      ]);
    });

    it('keeps error for each name when workflow has no input schema and inputs are provided', () => {
      expect(
        codes(
          check(
            { on: 'list', from: agentList, inputs: { a: 'item', b: 'item' } },
            definition(),
          ),
        ),
      ).toEqual(['error trigger-input-unknown', 'error trigger-input-unknown']);
    });

    it('skips property validation when the input schema has no property list', () => {
      expect(
        check(
          { on: 'list', from: agentList, inputs: { anything: 'item' } },
          definition({ type: 'object' }),
        ),
      ).toEqual([]);
    });

    it('warns when missing required properties in inputs', () => {
      expect(
        check({ on: 'list', from: agentList, inputs: { repo: 'item.repo' } }),
      ).toEqual([
        {
          level: 'warning',
          path: ['inputs', 'pr'],
          code: 'trigger-input-missing',
          params: { field: 'pr' },
          message: expect.stringMatching(/: pr$/),
        },
      ]);
    });

    it('passes input or data unchanged without checking properties', () => {
      expect(check({ on: 'list', from: agentList, input: 'item.x' })).toEqual(
        [],
      );
      expect(check({ on: 'list', from: agentList })).toEqual([]);
    });
  });
});
