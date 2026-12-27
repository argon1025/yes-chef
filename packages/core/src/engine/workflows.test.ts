import { readFile, readdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { TaskState } from '../records.js';
import type { WorkflowDefinition } from '@yes-chef/workflow';
import type { Issue, ValidateWorkflow } from '../workflow/types.js';
import { AgentUnavailableError } from '../agents/adapter.js';
import { FakeAdapter } from '../test-support/fake-adapter.js';
import { MemoryWorkflowRepo, testPlugin } from '../test-support/fakes.js';
import {
  createTestEngine,
  type TestEngine,
} from '../test-support/test-engine.js';
import {
  agentNode,
  conditionNode,
  workflow,
} from '../test-support/workflows.js';
import { checkTrigger } from '../triggers/index.js';
import { validateWorkflow } from '../workflow/validate.js';
import { randomId } from './ids.js';

let t: TestEngine;
afterEach(async () => {
  await t.cleanup();
});

const issue = (code: string): Issue => ({ code, message: `${code} issue` });

/** If the name is "error", throw an error. If "warning", emit a warning during validation. */
const validate: ValidateWorkflow = (input) => {
  const definition = input as WorkflowDefinition;
  if (definition.name === 'Invalid') {
    return { definition: null, errors: [issue('bad')], warnings: [] };
  }
  return {
    definition,
    errors: [],
    warnings: definition.name === 'Warning' ? [issue('warn')] : [],
  };
};

const daily = (name = 'Daily') =>
  workflow([agentNode('n1')], {
    name,
    triggers: [{ id: 'cron', on: 'cron', cron: '0 9 * * *' }],
  });

describe('workflow review sample', () => {
  it('starts a fresh review on save and excludes later failures of earlier plans even after restart', async () => {
    const initial = workflow([agentNode('draft')]);
    t = await createTestEngine({ workflows: { w: initial }, validate });
    const old = await t.engine.createTask('w', {
      trigger: 'manual',
      input: 'first',
    });
    await t.engine.idle();
    const prior = t.adapter.last;
    await t.engine.sendMessage(old.id, prior.runId, 'More detail');
    expect(
      (await t.engine.reviewWorkflow('w')).sample[0]?.improvementAt,
    ).toBeTruthy();
    await expect(
      t.engine.updateWorkflow(
        'w',
        { ...initial, name: 'Invalid' },
        { strict: true },
      ),
    ).rejects.toMatchObject({ code: 'INVALID' });
    expect((await t.engine.reviewWorkflow('w')).totalTasks).toBe(1);
    const edited = await t.engine.updateWorkflow('w', {
      ...initial,
      name: 'New draft',
    });
    expect(edited.revision).not.toBe(old.workflowRevision);
    prior.turnFailed('Earlier plan failed');
    await t.engine.idle();
    expect(t.task(old.id).reason).toBe('error');
    expect(await t.engine.reviewWorkflow('w')).toMatchObject({
      totalTasks: 0,
      priorTasks: 1,
      sample: [],
    });
    const fresh = await t.engine.createTask('w', {
      trigger: 'manual',
      input: 'next',
    });
    await t.engine.idle();
    expect(fresh.workflowRevision).toBe(edited.revision);
    expect(t.task(fresh.id).improvementAt).toBeNull();
    t.adapter.last.turnFailed('New failure');
    await t.engine.idle();
    t = await t.restart();
    expect(t.engine.listTasks()).toHaveLength(2);
    expect((await t.engine.reviewWorkflow('w')).sample).toMatchObject([
      { id: fresh.id, reason: 'error', improvementAt: expect.any(String) },
    ]);
  });

  it('keeps a bounded, workflow-specific sample including the latest signal without raw input', async () => {
    const source = workflow([agentNode('draft')]);
    t = await createTestEngine({ workflows: { w: source, other: source } });
    for (let i = 0; i < 12; i++) {
      const at = new Date(i * 1000).toISOString();
      await t.tasks.create(
        {
          workflow: i === 11 ? 'other' : 'w',
          id: 't' + i,
          title: 'Private title',
          trigger: { id: 'manual', on: 'manual' },
          input: 'Private data',
          createdAt: at,
          updatedAt: at,
          current: null,
          status: 'finished',
          reason: 'done',
          improvementAt: i < 2 ? at : null,
          totalTokens: i,
        },
        source,
      );
    }
    const result = await t.engine.reviewWorkflow('w');
    expect(result.totalTasks).toBe(11);
    expect(result.sample.map((t) => t.id)).toEqual([
      't10',
      't9',
      't8',
      't7',
      't6',
      't5',
      't4',
      't3',
      't1',
    ]);
    expect(result.sample[0]).toMatchObject({
      totalTokens: 10,
      trigger: 'manual',
    });
    expect(JSON.stringify(result)).not.toContain('Private');
  });
});

describe('validateWorkflow', () => {
  it('does not run disabled schedules or list mappings even when a file bypasses validation', async () => {
    const source = workflow([agentNode('n1')], {
      triggers: [
        { id: 'direct', on: 'manual' },
        {
          id: 'ids',
          on: 'cron',
          cron: '*/5 * * * *',
          each: 'all',
          from: { values: ['A', 'A'] },
        },
        {
          id: 'badMap',
          on: 'cron',
          cron: '*/5 * * * *',
          each: 'all',
          from: { use: 'test/issues' },
          input: 'other.name',
        },
        { id: 'empty', on: 'list', from: { values: [] } },
        { id: 'schedule', on: 'cron', cron: 'bad' },
      ],
    });
    const fetch = vi.fn(() => []);
    t = await createTestEngine({
      validate: validateWorkflow,
      workflows: { w: source },
      plugins: [testPlugin({ sources: { issues: { items: fetch } } })],
    });
    const detail = await t.engine.getWorkflow('w');
    expect(detail.errors.map((issue) => issue.trigger)).toEqual([
      'ids',
      'badMap',
      'empty',
      'schedule',
    ]);
    expect(t.cron.entries).toEqual([]);
    await expect(t.engine.getCron('w')).rejects.toMatchObject({
      code: 'INVALID',
      issues: detail.errors,
    });
    t.cron.fire('w/ids');
    t.cron.fire('w/badMap');
    await t.engine.idle();
    expect(fetch).not.toHaveBeenCalled();
    expect(t.tasks.list()).toEqual([]);
    await expect(t.engine.getList('w', 'empty')).rejects.toMatchObject({
      code: 'INVALID',
    });
    await expect(
      t.engine.createTask('w', { trigger: 'direct', input: 'A' }),
    ).rejects.toMatchObject({ code: 'INVALID', issues: detail.errors });
  });

  it('blocks every new entry on a node error, including stale scheduled callbacks, and keeps prior tasks intact', async () => {
    const from = { use: 'test/issues' };
    const source: WorkflowDefinition = {
      version: 1,
      ui: { icon: { name: 'workflow', color: 'grey' } },
      name: 'Review',
      triggers: [
        { id: 'direct', on: 'manual' },
        { id: 'select', on: 'list', from },
        { id: 'watch', on: 'cron', from, cron: '0 9 * * *', each: 'all' },
        { id: 'terminal', on: 'cli' },
      ],
      start: 'done',
      nodes: [
        {
          id: 'done',
          name: 'End',
          type: 'end',
          result: 'input',
          outcome: 'done',
        },
      ],
      edges: [],
    };
    const fetch = vi.fn(() => [{ id: 'A', title: 'A', data: 'A' }]);
    t = await createTestEngine({
      validate: validateWorkflow,
      workflows: { w: source },
      plugins: [testPlugin({ sources: { issues: { items: fetch } } })],
    });
    const existing = await t.engine.createTask('w', {
      trigger: 'direct',
      input: 'before',
    });
    await t.engine.idle();
    t.workflows.edit('w', (definition) => {
      const node = definition.nodes[0]!;
      if (node.type === 'end') node.result = 'missing';
    });
    const { errors } = await t.engine.getWorkflow('w');
    expect(errors).toMatchObject([{ code: 'ref-unknown-node', node: 'done' }]);
    const blocked = {
      code: 'INVALID',
      diagnostic: { code: 'WORKFLOW_INVALID' },
      issues: errors,
    };
    await expect(
      t.engine.createTask('w', { trigger: 'direct', input: 'B' }),
    ).rejects.toMatchObject(blocked);
    await expect(t.engine.refreshList('w', 'select')).rejects.toMatchObject(
      blocked,
    );
    await expect(
      t.engine.createTask('w', { trigger: 'select', items: ['A'] }),
    ).rejects.toMatchObject(blocked);
    await expect(t.engine.triggerByCli('w', 'C')).rejects.toMatchObject(
      blocked,
    );
    t.cron.fire('w/watch');
    await t.engine.idle();
    expect(fetch).not.toHaveBeenCalled();
    expect(t.tasks.list()).toHaveLength(1);
    expect(t.engine.getTask(existing.id).definition).toEqual(source);
    await t.engine.updateWorkflow('w', source);
    t.cron.fire('w/watch');
    await t.engine.idle();
    expect(fetch).toHaveBeenCalledOnce();
    expect(t.tasks.list()).toHaveLength(2);
  });

  it('keeps warnings visible without blocking a valid entry point', async () => {
    const source = workflow([agentNode('n1')], {
      triggers: [
        { id: 'old', on: 'list', from: { use: 'missing/tools' } },
        { id: 'direct', on: 'manual' },
      ],
    });
    t = await createTestEngine({
      validate: validateWorkflow,
      workflows: { w: source },
    });
    expect(await t.engine.getWorkflow('w')).toMatchObject({
      errors: [],
      warnings: [{ code: 'unknown-plugin' }],
    });
    await expect(
      t.engine.createTask('w', { trigger: 'direct', input: 'B' }),
    ).resolves.toMatchObject({ input: 'B' });
  });

  it('exposes invalid trigger fields to the assistant and stops the entire workflow until a valid save', async () => {
    const old = {
      id: 'old',
      on: 'cron' as const,
      cron: '0 9 * * *',
      paused: true,
      from: { values: ['A'] },
      each: 'all' as const,
    };
    const pick = { id: 'pick', on: 'manual' as const, from: { values: ['A'] } };
    const valid = daily();
    const source = { ...valid, triggers: [old, pick, ...valid.triggers] };
    t = await createTestEngine({
      validate: validateWorkflow,
      workflows: { w: source },
    });
    const detail = await t.engine.getWorkflow('w');
    expect(detail.definition).toEqual(source);
    expect(detail.errors).toMatchObject([
      { code: 'field-unknown', trigger: 'old', path: ['paused'] },
      { code: 'trigger-fields', trigger: 'pick', path: ['from'] },
    ]);
    expect(await t.engine.validateWorkflow(source)).toMatchObject({
      definition: null,
      errors: detail.errors,
    });
    await expect(t.engine.updateWorkflow('w', source)).rejects.toMatchObject({
      code: 'INVALID',
    });
    expect(t.cron.entries).toEqual([]);
    await expect(t.engine.getCron('w')).rejects.toMatchObject({
      code: 'INVALID',
      issues: detail.errors,
    });
    await expect(
      t.engine.previewCron('w', 'old', 'once'),
    ).rejects.toMatchObject({ code: 'INVALID' });
    t.cron.fire('w/old');
    t.cron.fire('w/cron');
    await t.engine.idle();
    expect(await t.deps.lists.get('w', 'old')).toBeNull();
    expect(t.tasks.list()).toEqual([]);
    expect((await t.engine.getWorkflow('w')).definition).toEqual(source);
    const corrected = {
      ...valid,
      triggers: [
        { ...valid.triggers[0]!, id: 'old' },
        { ...pick, on: 'list' },
        ...valid.triggers,
      ],
    };
    expect((await t.engine.updateWorkflow('w', corrected)).errors).toEqual([]);
    expect(t.cron.entries.map((entry) => entry.key)).toEqual([
      'w/old',
      'w/cron',
    ]);
    t.cron.fire('w/cron');
    await t.engine.idle();
    expect(t.tasks.list().map((task) => task.trigger.id)).toEqual(['cron']);
  });

  it('checks explicit permission IDs for nodes and list agents before model discovery', async () => {
    t = await createTestEngine({ validate: validateWorkflow });
    const bad = agentNode('work', { permission: 'unsupported' });
    const definition = workflow([bad], {
      triggers: [
        {
          id: 'items',
          on: 'list',
          from: {
            agent: {
              agent: 'claude',
              model: 'sonnet',
              permission: 'unsupported',
              prompt: 'Find items',
            },
          },
        },
      ],
    });
    const result = await t.engine.validateWorkflow(definition);
    expect(result.errors).toMatchObject([
      {
        code: 'unsupported-permission',
        trigger: 'items',
        path: ['from', 'agent', 'permission'],
      },
      { code: 'unsupported-permission', node: 'work', path: ['permission'] },
    ]);
    const valid = workflow([agentNode('known', { permission: 'auto' })]);
    expect((await t.engine.validateWorkflow(valid)).errors).toEqual([]);
  });

  it('accepts a single agent with inherited permissions and optional field metadata even in strict mode', async () => {
    t = await createTestEngine({ validate: validateWorkflow });
    const modes = vi.spyOn(t.adapter, 'permissionModes');
    const fields = { type: 'object', properties: { text: { type: 'string' } } };
    const definition = workflow(
      [
        agentNode('work', {
          prompt: { template: '{{input.text}} in {{input}}' },
          output: fields,
        }),
      ],
      { input: fields },
    );
    const saved = await t.engine.createWorkflow('one', definition, {
      strict: true,
    });
    expect(saved).toEqual({
      id: 'one',
      definition,
      revision: 1,
      errors: [],
      warnings: [],
    });
    expect(modes).not.toHaveBeenCalled();
  });

  it('validates effort against the selected model for both nodes and list sources', async () => {
    const adapter = new FakeAdapter({
      models: [
        { id: 'sonnet', label: 'Sonnet', efforts: ['low', 'high'] },
        { id: 'fast', label: 'Fast', efforts: ['low'] },
      ],
    });
    t = await createTestEngine({
      adapters: [adapter],
      validate: validateWorkflow,
    });
    await t.engine.listAgents();
    const definition = (effort: string) =>
      workflow([agentNode('work', { effort })], {
        triggers: [
          {
            id: 'pick',
            on: 'list',
            from: {
              agent: { agent: 'claude', model: 'fast', prompt: 'List', effort },
            },
          },
        ],
      });
    expect((await t.engine.validateWorkflow(definition('low'))).errors).toEqual(
      [],
    );
    expect(
      (await t.engine.validateWorkflow(definition('high'))).errors,
    ).toMatchObject([
      {
        code: 'unsupported-effort',
        trigger: 'pick',
        path: ['from', 'agent', 'effort'],
      },
    ]);
    expect(
      (await t.engine.validateWorkflow(definition('max'))).errors,
    ).toContainEqual(
      expect.objectContaining({
        code: 'unsupported-effort',
        node: 'work',
        path: ['effort'],
      }),
    );
    for (const invalid of ['default', '', ' high ']) {
      const { errors } = await t.engine.validateWorkflow(definition(invalid));
      expect(errors).toMatchObject([
        {
          code: 'select-effort',
          trigger: 'pick',
          path: ['from', 'agent', 'effort'],
        },
        { code: 'select-effort', node: 'work', path: ['effort'] },
      ]);
    }
  });

  it('keeps definition intact without agent but halts only when path is actually executed', async () => {
    t = await createTestEngine({ adapters: [], validate: validateWorkflow });
    const definition = workflow(
      [
        conditionNode('check', 'input', 'run'),
        agentNode('work'),
        { id: 'skipped', type: 'end', name: 'Skipped', outcome: 'done' },
      ],
      {
        edges: [
          { from: 'check', when: 'match', to: 'work' },
          { from: 'check', when: 'default', to: 'skipped' },
        ],
      },
    );
    expect(await t.engine.listAgents()).toEqual([]);
    const saved = await t.engine.createWorkflow('w', definition);
    expect(saved.definition).toEqual(definition);
    expect(saved.warnings).toContainEqual(
      expect.objectContaining({ code: 'unknown-agent', node: 'work' }),
    );
    const skipped = await t.engine.createTask('w', {
      trigger: 'manual',
      input: 'skip',
    });
    const blocked = await t.engine.createTask('w', {
      trigger: 'manual',
      input: 'run',
    });
    await t.engine.idle();
    expect(t.task(skipped.id)).toMatchObject({
      status: 'finished',
      reason: 'done',
    });
    expect(t.task(blocked.id)).toMatchObject({
      status: 'stopped',
      reason: 'error',
      current: { node: 'work', agent: 'claude', model: 'sonnet' },
    });
  });

  it('uses only queried state for warnings and re-fetches or replaces model only during save or run', async () => {
    const adapter = new FakeAdapter({
      models: [{ id: 'opus', label: 'Opus' }],
    });
    const probe = vi.spyOn(adapter, 'models');
    t = await createTestEngine({
      adapters: [adapter],
      validate: validateWorkflow,
    });
    const definition = workflow([agentNode('work')]);
    expect((await t.engine.validateWorkflow(definition)).warnings).toEqual([]);
    expect(probe).not.toHaveBeenCalled();
    await t.engine.listAgents();
    const saved = await t.engine.createWorkflow('w', definition);
    expect(saved.warnings).toMatchObject([
      { code: 'unknown-model', node: 'work', path: ['model'] },
    ]);
    expect(saved.definition).toEqual(definition);
    await t.engine.createTask('w', { trigger: 'manual', input: 'run' });
    await t.engine.idle();
    expect(adapter.last.options.model).toBe('sonnet');
    expect(probe).toHaveBeenCalledOnce();
    adapter.modelList = [{ id: 'sonnet', label: 'Sonnet' }];
    await t.engine.listAgents();
    expect((await t.engine.getWorkflow('w')).warnings).toEqual([]);
    expect(probe).toHaveBeenCalledTimes(2);
  });

  it('distinguishes between uninstalled, login required, no model, and fetch failure per agent', async () => {
    t = await createTestEngine({
      adapters: [
        new FakeAdapter({
          id: 'absent',
          models: new AgentUnavailableError('None', 'not-installed'),
        }),
        new FakeAdapter({
          id: 'login',
          models: new AgentUnavailableError('Auth', 'login-required'),
        }),
        new FakeAdapter({
          id: 'empty',
          models: [{ id: 'default', label: 'Default' }],
        }),
        new FakeAdapter({ id: 'error', models: new Error('Query failed') }),
        new FakeAdapter(),
      ],
      validate: validateWorkflow,
    });
    expect((await t.engine.listAgents()).map((a) => a.status)).toEqual([
      'not-installed',
      'login-required',
      'no-models',
      'error',
      'available',
    ]);
    const definition = workflow([agentNode('work', { agent: 'absent' })], {
      triggers: [
        {
          id: 't',
          on: 'list',
          from: { agent: { agent: 'login', model: 'opus', prompt: 'List' } },
        },
      ],
    });
    const saved = await t.engine.createWorkflow('w', definition);
    expect(saved.warnings).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          code: 'agent-unavailable',
          trigger: 't',
          path: ['from', 'agent', 'agent'],
        }),
        expect.objectContaining({
          code: 'agent-unavailable',
          node: 'work',
          path: ['agent'],
        }),
      ]),
    );
    expect(saved.definition).toEqual(definition);
  });

  it('passes through adapter, loaded plugin, plugin config profile, and cron checks for validation', async () => {
    let context: Parameters<ValidateWorkflow>[1] | undefined;
    t = await createTestEngine({
      adapters: [new FakeAdapter(), new FakeAdapter({ id: 'codex' })],
      validate: (_input, received) => {
        context = received;
        return { definition: null, errors: [], warnings: [] };
      },
    });
    await t.engine.createProfile({
      plugin: 'test',
      type: 'bot',
      name: 'Bot',
      values: { token: 's3cret-token' },
    });
    await t.engine.validateWorkflow({ any: 1 });
    expect(context).toMatchObject({
      agents: ['claude', 'codex'],
      profiles: [{ id: 'profile_1', plugin: 'test', type: 'bot' }],
    });
    expect(context).not.toHaveProperty('defaultAgent');
    expect(context!.pluginNodes.map((node) => node.use)).toEqual([
      'test/echo',
      'test/send',
      'test/notify',
    ]);
    expect(context!.pluginNodes[1]).toMatchObject({
      use: 'test/send',
      profile: 'bot',
    });
    expect(context!.pluginSources).toEqual([
      expect.objectContaining({ use: 'test/issues' }),
    ]);
    expect(JSON.stringify(context!.profiles)).not.toContain('s3cret-token');
    expect(context!.checkCron('bad')).toBe('Invalid cron expression');
    expect(context!.checkTrigger).toBe(checkTrigger);
  });

  it('does not apply or revalidate manual defaults when running a stored workflow', async () => {
    const def = workflow(
      [{ type: 'end', id: 'stop', name: 'End', outcome: 'done' }],
      {
        triggers: [
          { on: 'manual', id: 'manual' },
          { on: 'cli', id: 'cli' },
          {
            on: 'cron',
            id: 'daily',
            cron: '0 9 * * *',
            input: { value: { count: 2 } },
          },
        ],
        input: {
          type: 'object',
          required: ['count'],
          properties: { count: { type: 'integer', default: 'legacy' } },
        },
      },
    );
    t = await createTestEngine({
      validate: validateWorkflow,
      workflows: { w: def },
    });
    expect((await t.engine.getWorkflow('w')).errors).toEqual([]);
    expect(t.cron.entries).toHaveLength(1);
    await expect(t.engine.updateWorkflow('w', def)).rejects.toMatchObject({
      code: 'INVALID',
      issues: [{ code: 'input-default' }],
    });
    await expect(
      t.engine.createTask('w', { trigger: 'manual', input: {} }),
    ).rejects.toMatchObject({ code: 'INVALID' });
    await expect(
      t.engine.createTask('w', { trigger: 'manual', input: { count: 0 } }),
    ).resolves.toMatchObject({ input: { count: 0 } });
  });

  it('errors for fixed input in periodic triggers when mismatched with input schema', async () => {
    t = await createTestEngine({ validate: validateWorkflow });
    const definition = workflow([agentNode('n1')], {
      input: {
        type: 'object',
        properties: { pr: { type: 'string' } },
        required: ['pr'],
      },
      triggers: [
        {
          id: 'daily',
          on: 'cron',
          cron: '0 9 * * *',
          input: { value: 'Scheduled check' },
        },
      ],
    });

    const result = await t.engine.validateWorkflow(definition);

    expect(result.errors).toEqual([
      {
        code: 'cron-input',
        path: ['input'],
        params: {
          detail: [
            {
              code: 'value-type',
              message: '(root) must be object',
              params: { path: [], types: ['object'] },
            },
          ],
        },
        message: expect.any(String),
        trigger: 'daily',
      },
    ]);
    await expect(
      t.engine.createWorkflow('daily', definition),
    ).rejects.toMatchObject({
      code: 'INVALID',
      issues: [expect.objectContaining({ code: 'cron-input' })],
    });
    expect(t.cron.entries).toEqual([]);
  });
});

describe('createWorkflow', () => {
  it('prevents strict writes and schedule changes on warnings for both create and update', async () => {
    t = await createTestEngine({ validate, workflows: { existing: daily() } });
    const initialCron = structuredClone(t.cron.entries);
    const warning = {
      code: 'INVALID',
      diagnostic: { code: 'WORKFLOW_WARNINGS' },
      issues: [issue('warn')],
    };
    await expect(
      t.engine.createWorkflow('new', daily('Warning'), { strict: true }),
    ).rejects.toMatchObject(warning);
    await expect(
      t.engine.updateWorkflow('existing', daily('Warning'), { strict: true }),
    ).rejects.toMatchObject(warning);
    expect(await t.workflows.get('new')).toBeNull();
    expect((await t.workflows.get('existing'))?.definition).toEqual(daily());
    expect(t.cron.entries).toEqual(initialCron);
    const saved = await t.engine.createWorkflow('new', daily(), {
      strict: true,
    });
    expect(saved.warnings).toEqual([]);
  });

  it('validates on save and notifies after reconfiguring the interval', async () => {
    t = await createTestEngine({ validate });
    const detail = await t.engine.createWorkflow('daily', daily('Warning'));
    expect(detail).toEqual({
      id: 'daily',
      revision: 1,
      definition: daily('Warning'),
      errors: [],
      warnings: [issue('warn')],
    });
    expect((await t.workflows.get('daily'))!.definition).toEqual(
      daily('Warning'),
    );
    expect(t.cron.entries).toEqual([{ key: 'daily/cron', cron: '0 9 * * *' }]);
    expect(t.stream).toContainEqual({ type: 'workflows' });
  });

  it('returns INVALID for wrong ID, CONFLICT if already exists, and INVALID with error details if error occurs', async () => {
    t = await createTestEngine({ validate, workflows: { daily: daily() } });
    await expect(
      t.engine.createWorkflow('../x', daily()),
    ).rejects.toMatchObject({ code: 'INVALID' });
    await expect(
      t.engine.createWorkflow('daily', daily()),
    ).rejects.toMatchObject({ code: 'CONFLICT' });
    await expect(
      t.engine.createWorkflow('new', daily('Invalid')),
    ).rejects.toMatchObject({ code: 'INVALID', issues: [issue('bad')] });
    expect(await t.workflows.get('new')).toBeNull();
  });
});

describe('generates a workflow ID when none is provided', () => {
  it('returns a workflow_id starting with workflow_ and consisting of lowercase letters and digits, 8 characters long', async () => {
    t = await createTestEngine({ validate, ids: randomId });

    const detail = await t.engine.createWorkflow(undefined, daily());

    expect(detail.id).toMatch(/^workflow_[0-9a-z]{8}$/);
    expect(detail.definition).toEqual(daily());
    expect((await t.workflows.get(detail.id))!.definition).toEqual(daily());
    expect(t.cron.entries).toEqual([
      { key: `${detail.id}/cron`, cron: '0 9 * * *' },
    ]);
  });

  it('does not overwrite an existing workflow when the same ID is generated simultaneously', async () => {
    const ids = ['workflow_same', 'workflow_same', 'workflow_next'];
    t = await createTestEngine({ validate, ids: () => ids.shift()! });
    const [a, b] = await Promise.all(
      ['A', 'B'].map((name) => t.engine.createWorkflow(undefined, daily(name))),
    );
    expect(a!.id).not.toBe(b!.id);
    expect((await t.engine.getWorkflow(a!.id)).definition.name).toBe('A');
    expect((await t.engine.getWorkflow(b!.id)).definition.name).toBe('B');
  });

  it('keeps trying a new ID if it conflicts with an existing workflow ID, treats unopened workflow folders as existing', async () => {
    const drawn = [
      'workflow_aaaaaaaa',
      'workflow_bbbbbbbb',
      'workflow_cccccccc',
    ];
    const workflows = new MemoryWorkflowRepo({ workflow_aaaaaaaa: daily() });
    workflows.breakFile('workflow_bbbbbbbb');
    t = await createTestEngine({
      validate,
      workflows,
      ids: (kind) => (kind === 'workflow' ? drawn.shift()! : `${kind}-1`),
    });

    const detail = await t.engine.createWorkflow(undefined, daily('New'));

    expect(detail.id).toBe('workflow_cccccccc');
    expect(drawn).toEqual([]);
    expect((await t.workflows.get('workflow_aaaaaaaa'))!.definition).toEqual(
      daily(),
    );
    expect((await t.workflows.get('workflow_cccccccc'))!.definition).toEqual(
      daily('New'),
    );
  });

  it('returns INVALID if definition has errors and does not save anything', async () => {
    t = await createTestEngine({ validate });

    await expect(
      t.engine.createWorkflow(undefined, daily('Invalid')),
    ).rejects.toMatchObject({ code: 'INVALID', issues: [issue('bad')] });
    expect(await t.workflows.list()).toEqual([]);
  });

  it('fails if ID generation function keeps producing duplicate IDs without stopping', async () => {
    t = await createTestEngine({
      validate,
      workflows: { workflow_same: daily() },
      ids: (kind) => (kind === 'workflow' ? 'workflow_same' : `${kind}-1`),
    });

    await expect(t.engine.createWorkflow(undefined, daily())).rejects.toThrow(
      /unique workflow ID/,
    );
  });
});

describe('updateWorkflow, deleteWorkflow', () => {
  it('returns the latest cycle list instead of overwriting during slow retrieval', async () => {
    t = await createTestEngine({ validate });
    const started = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    const list = t.workflows.list.bind(t.workflows);
    vi.spyOn(t.workflows, 'list').mockImplementationOnce(async () => {
      const snapshot = await list();
      started.resolve();
      await release.promise;
      return snapshot;
    });
    const first = t.engine.createWorkflow('first', daily());
    await started.promise;
    const second = t.engine.createWorkflow('second', daily());
    // Allows two consecutive operations in the memory store, including the subsequent actions after the second
    // save.
    await new Promise((resolve) => setImmediate(resolve));
    release.resolve();
    await Promise.all([first, second]);
    expect(t.cron.entries.map(({ key }) => key)).toEqual([
      'first/cron',
      'second/cron',
    ]);
  });

  it('keeps the cycle updated after each edit and deletion', async () => {
    t = await createTestEngine({ validate, workflows: { daily: daily() } });
    expect(t.cron.entries).toHaveLength(1);
    await t.engine.updateWorkflow(
      'daily',
      workflow([agentNode('n1')], { name: 'Daily' }),
    );
    expect(t.cron.entries).toEqual([]);
    await t.engine.updateWorkflow('daily', daily());
    expect(t.cron.entries).toHaveLength(1);
    await t.engine.deleteWorkflow('daily');
    expect(t.cron.entries).toEqual([]);
    expect(await t.workflows.get('daily')).toBeNull();
    expect(t.stream.filter((event) => event.type === 'workflows')).toHaveLength(
      3,
    );
  });

  it('removes an unreadable workflow from its group and saved order without dropping empty groups', async () => {
    t = await createTestEngine({
      config: {
        workflowGroups: [
          { name: 'Broken', color: 'blue', workflows: ['broken'] },
          { name: 'Other', workflows: ['keep'] },
        ],
        workflowOrder: ['keep', 'broken'],
      },
    });
    t.workflows.breakFile('broken', 'Invalid JSON');
    await expect(t.engine.getWorkflow('broken')).rejects.toMatchObject({
      code: 'INVALID',
    });
    await t.engine.deleteWorkflow('broken');
    expect(await t.workflows.get('broken')).toBeNull();
    const config = t.engine.getConfig();
    expect(config).toMatchObject({
      workflowGroups: [
        { name: 'Broken', color: 'blue', workflows: [] },
        { name: 'Other', workflows: ['keep'] },
      ],
      workflowOrder: ['keep'],
    });
    expect(t.stream).toContainEqual({ type: 'config', config });
  });

  it('returns NOT_FOUND for a non-existent workflow', async () => {
    t = await createTestEngine({ validate });
    await expect(
      t.engine.updateWorkflow('nope', daily()),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await expect(t.engine.deleteWorkflow('nope')).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });
  });

  it('keeps from saving when an error occurs during editing', async () => {
    t = await createTestEngine({ validate, workflows: { daily: daily() } });
    await expect(
      t.engine.updateWorkflow('daily', daily('Invalid')),
    ).rejects.toMatchObject({ code: 'INVALID' });
    expect((await t.workflows.get('daily'))!.definition!.name).toBe('Daily');
  });
});

describe('workflow and task history deletion', () => {
  /**
   * Creates a task to interrupt and immediately updates the status in the store. Deletion only checks the saved
   * state.
   */
  async function taskIn(state: TaskState, workflowId = 'w'): Promise<string> {
    const task = await t.engine.createTask(workflowId, {
      trigger: 'manual',
      input: 'x',
    });
    await t.engine.idle();
    await t.engine.interrupt(task.id);
    const record = t.task(task.id);
    delete record.reason;
    delete record.error;
    await t.tasks.save({ ...record, ...state });
    await t.engine.idle();
    return task.id;
  }

  const folder = (workflowId: string) => join(t.paths.workflows, workflowId);

  /**
   * Remaining items in the workflow folder. The test workflow repository exists in memory, so folders are not
   * deleted. After deleting workflow and list repositories, only empty folders remain. The core.test.ts file
   * handles the full deletion of the folder.
   */
  const left = (workflowId: string) =>
    readdir(folder(workflowId)).catch(() => [] as string[]);

  /** A workflow with both direct input and Cron triggers. */
  const both = () =>
    workflow([agentNode('n1')], {
      triggers: [
        { id: 'manual', on: 'manual' },
        { id: 'cron', on: 'cron', cron: '0 9 * * *' },
      ],
    });

  it('removes only selected finished tasks and their workspaces across restarts', async () => {
    t = await createTestEngine({ workflows: { w: both(), other: both() } });
    const done = await taskIn({ status: 'finished', reason: 'done' });
    const failed = await taskIn({ status: 'finished', reason: 'failed' });
    const closed = await taskIn({ status: 'finished', reason: 'closed' });
    const other = await taskIn({ status: 'finished', reason: 'done' }, 'other');
    const file = (id: string) => join(t.tasks.workspaceDir(id), 'output.txt');
    const shared = join(await t.tasks.prepareShared('w'), 'keep.txt');
    for (const id of [done, failed, closed, other])
      await writeFile(file(id), id);
    await writeFile(shared, 'keep');
    const notices = t.stream.length;

    await t.engine.deleteTaskHistory('w', [failed, done, failed]);

    expect(t.stream.slice(notices)).toEqual([
      { type: 'tasks-deleted', taskIds: [failed, done] },
    ]);
    expect(await readdir(join(folder('w'), 'tasks'))).toEqual([closed]);
    expect(t.tasks.get(done)).toBeUndefined();
    expect(t.tasks.get(failed)).toBeUndefined();
    expect(
      (await t.engine.listWorkflows()).find((w) => w.id === 'w')?.counts
        .finished,
    ).toBe(1);
    t = await t.restart();
    expect(t.tasks.get(done)).toBeUndefined();
    expect(await readFile(file(closed), 'utf8')).toBe(closed);
    expect(await readFile(file(other), 'utf8')).toBe(other);
    expect(await readFile(shared, 'utf8')).toBe('keep');
    expect(t.cron.entries).toHaveLength(2);
  });

  it('rejects the whole selection for an invalid, missing, foreign or unfinished task', async () => {
    t = await createTestEngine({ workflows: { w: both(), other: both() } });
    const done = await taskIn({ status: 'finished', reason: 'done' });
    const invalid = [
      await taskIn({ status: 'finished', reason: 'closed' }, 'other'),
      await taskIn({ status: 'stopped', reason: 'interrupted' }),
      await taskIn({ status: 'action-required', reason: 'question' }),
      await taskIn({ status: 'queued' }),
      await taskIn({ status: 'running' }),
      'gone',
    ];
    const notices = t.stream.length;
    for (const ids of [[], [done, '../outside']]) {
      await expect(t.engine.deleteTaskHistory('w', ids)).rejects.toMatchObject({
        code: 'INVALID',
      });
    }
    await expect(
      t.engine.deleteTaskHistory('missing', [done]),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
    for (const id of invalid) {
      await expect(
        t.engine.deleteTaskHistory('w', [done, id]),
      ).rejects.toMatchObject({ code: 'CONFLICT' });
    }
    expect(t.tasks.get(done)).toBeDefined();
    expect(await readdir(join(folder('w'), 'tasks'))).toHaveLength(5);
    expect(t.stream.slice(notices)).toEqual([]);
  });

  it('reports only completed deletions when a later folder cannot be deleted', async () => {
    t = await createTestEngine({ workflows: { w: both() } });
    const first = await taskIn({ status: 'finished', reason: 'done' });
    const second = await taskIn({ status: 'finished', reason: 'closed' });
    const remove = t.tasks.removeTask.bind(t.tasks);
    vi.spyOn(t.tasks, 'removeTask')
      .mockImplementationOnce(remove)
      .mockRejectedValueOnce(new Error('Disk error'));
    const notices = t.stream.length;
    await expect(
      t.engine.deleteTaskHistory('w', [first, second]),
    ).rejects.toMatchObject({
      code: 'FAILED',
      diagnostic: {
        code: 'HISTORY_DELETE_FAILED',
        params: { count: 1, total: 2 },
      },
    });
    expect(t.stream.slice(notices)).toEqual([
      { type: 'tasks-deleted', taskIds: [first] },
    ]);
    expect(await readdir(join(folder('w'), 'tasks'))).toEqual([second]);
  });

  it.each<[string, TaskState]>([
    ['Queued', { status: 'queued' }],
    ['Running', { status: 'running' }],
    ['Tool approval', { status: 'action-required', reason: 'approval' }],
  ])(
    'rejects and does not delete if a task with %s exists',
    async (_name, state) => {
      t = await createTestEngine({ workflows: { w: both() } });
      const finished = await taskIn({ status: 'finished', reason: 'done' });
      const live = await taskIn(state);
      const notices = t.stream.length;

      const error = await t.engine.deleteWorkflow('w').then(
        () => null,
        (reason: unknown) => reason,
      );
      expect(error).toMatchObject({ code: 'CONFLICT' });
      expect((error as Error).message).toContain(live);
      expect((error as Error).message).not.toContain(finished);
      expect(await t.workflows.get('w')).not.toBeNull();
      expect(t.cron.entries).toHaveLength(1);
      expect(t.tasks.list().map((task) => task.id)).toEqual([finished, live]);
      expect(await readdir(join(folder('w'), 'tasks'))).toHaveLength(2);
      expect(t.stream.slice(notices)).toEqual([]);
    },
  );

  it("records and deletes a task if it's a question, completion confirmation, pause, or end without blocking", async () => {
    t = await createTestEngine({
      workflows: { w: both(), other: workflow([agentNode('n1')]) },
    });
    const ids = [
      await taskIn({ status: 'action-required', reason: 'question' }),
      await taskIn({ status: 'action-required', reason: 'review' }),
      await taskIn({ status: 'stopped', reason: 'error' }),
      await taskIn({ status: 'finished', reason: 'closed' }),
    ];
    const kept = await taskIn({ status: 'finished', reason: 'done' }, 'other');
    await t.deps.lists.set('w', 'prs', {
      items: [],
      fetchedAt: '2026-12-01T00:00:00.000Z',
    });
    expect((await readdir(folder('w'))).sort()).toEqual(['tasks', 'triggers']);
    const notices = t.stream.length;

    await t.engine.deleteWorkflow('w');

    expect(await t.workflows.get('w')).toBeNull();
    expect(await left('w')).toEqual([]);
    expect(t.tasks.list().map((task) => task.id)).toEqual([kept]);
    for (const id of ids) {
      expect(() => t.engine.getTask(id)).toThrow(
        expect.objectContaining({ code: 'NOT_FOUND' }),
      );
    }
    expect(await t.deps.lists.get('w', 'prs')).toBeNull();
    expect(t.cron.entries).toEqual([]);
    // The interface receives this notification and then re-reads the workflow and task lists.
    expect(t.stream.slice(notices)).toEqual([{ type: 'workflows' }]);

    // Tasks deleted cannot be restored even if re-enabled.
    t = await t.restart();
    expect(t.tasks.list().map((task) => task.id)).toEqual([kept]);
  });

  it('returns NOT_FOUND for a newly created task during deletion and does not recreate the deleted folder', async () => {
    t = await createTestEngine({ workflows: { w: both() } });
    await taskIn({ status: 'finished', reason: 'done' });

    const deleting = t.engine.deleteWorkflow('w');
    const creating = t.engine.createTask('w', {
      trigger: 'manual',
      input: 'x',
    });
    await deleting;
    await expect(creating).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await t.engine.idle();
    expect(await left('w')).toEqual([]);
    expect(t.tasks.list()).toEqual([]);
  });
});

describe('getWorkflow, listWorkflows', () => {
  it('can inspect a broken definition before saving a validated replacement to the same ID', async () => {
    t = await createTestEngine({ validate });
    t.workflows.breakFile('broken');
    await expect(t.engine.getWorkflowSource('missing')).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });
    expect(await t.engine.getWorkflowSource('broken')).toEqual({
      id: 'broken',
      source: '{"version":',
    });
    await expect(t.engine.getWorkflow('broken')).rejects.toMatchObject({
      code: 'INVALID',
    });
    const fixed = daily('Restored');
    await t.engine.updateWorkflow('broken', fixed);
    expect(await t.engine.getWorkflow('broken')).toMatchObject({
      id: 'broken',
      definition: fixed,
    });
    expect(
      JSON.parse((await t.engine.getWorkflowSource('broken')).source),
    ).toEqual(fixed);
  });

  it('returns the definition and current issue', async () => {
    t = await createTestEngine({
      validate,
      workflows: { daily: daily('Warning') },
    });
    t.workflows.breakFile('broken', 'Broken file');
    expect(await t.engine.getWorkflow('daily')).toEqual({
      id: 'daily',
      revision: 0,
      definition: daily('Warning'),
      errors: [],
      warnings: [issue('warn')],
    });
    await expect(t.engine.getWorkflow('nope')).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });
    await expect(t.engine.getWorkflow('broken')).rejects.toMatchObject({
      code: 'INVALID',
      diagnostic: {
        code: 'WORKFLOW_UNREADABLE',
        params: { workflow: 'broken', detail: 'Broken file' },
      },
    });
  });

  it('allows reading the saved icon from the workflow list', async () => {
    const icon = { name: 'git-pull-request', color: 'violet' };
    t = await createTestEngine({
      workflows: { review: { ...daily('Review pending'), ui: { icon } } },
    });
    expect(await t.engine.listWorkflows()).toMatchObject([
      { id: 'review', icon },
    ]);
  });

  it('counts tasks by workflow and status', async () => {
    t = await createTestEngine({
      workflows: { w: workflow([agentNode('n1')], { name: 'Review' }) },
      config: { maxConcurrentAgents: 1 },
    });
    t.workflows.breakFile('broken', 'Broken file');
    const create = async () => {
      const task = await t.engine.createTask('w', {
        trigger: 'manual',
        input: 'x',
      });
      await t.engine.idle();
      return task.id;
    };
    const done = await create();
    const running = await create();
    await t.engine.declareDone(t.adapter.last.runId, 'r');
    t.adapter.last.tryStop();
    await t.engine.idle();
    const interrupted = await create();
    const closed = await create();
    await t.engine.interrupt(interrupted);
    await t.engine.close(closed);
    const queued = await create();
    expect(
      [done, running, interrupted, closed, queued].map((id) => {
        const { status, reason } = t.task(id);
        return reason ? `${status}/${reason}` : status;
      }),
    ).toEqual([
      'finished/done',
      'running',
      'stopped/interrupted',
      'finished/closed',
      'queued',
    ]);

    expect(await t.engine.listWorkflows()).toEqual([
      {
        id: 'broken',
        name: 'broken',
        error: expect.objectContaining({
          code: 'WORKFLOW_UNREADABLE',
          params: { workflow: 'broken', detail: 'Broken file' },
        }),
        file: '/data/workflows/broken/workflow.json',
        triggers: [],
        counts: { active: 0, attention: 0, finished: 0 },
      },
      {
        id: 'w',
        name: 'Review',
        icon: { name: 'workflow', color: 'grey' },
        triggers: [{ id: 'manual', on: 'manual' }],
        counts: { active: 2, attention: 1, finished: 2 },
      },
    ]);
  });
});

describe('retrieves a task', () => {
  it('lists tasks ordered by newest, filtered by workflow and status', async () => {
    t = await createTestEngine({
      workflows: {
        w: workflow([agentNode('n1')]),
        v: workflow([agentNode('n1')]),
      },
    });
    t.clock.advance(1000);
    await t.engine.createTask('w', { trigger: 'manual', input: 'a' });
    t.clock.advance(1000);
    await t.engine.createTask('v', { trigger: 'manual', input: 'b' });
    t.clock.advance(1000);
    await t.engine.createTask('w', { trigger: 'manual', input: 'c' });
    await t.engine.idle();
    await t.engine.interrupt('task_3');
    expect(t.engine.listTasks().map((task) => task.id)).toEqual([
      'task_3',
      'task_2',
      'task_1',
    ]);
    expect(
      t.engine.listTasks({ workflow: 'w' }).map((task) => task.id),
    ).toEqual(['task_3', 'task_1']);
    expect(
      t.engine.listTasks({ status: 'running' }).map((task) => task.id),
    ).toEqual(['task_2', 'task_1']);
  });

  it('returns the most recent result for each task and node', async () => {
    t = await createTestEngine({
      workflows: {
        w: workflow([agentNode('n1', { name: 'Review' }), agentNode('n2')]),
      },
    });
    const { id } = await t.engine.createTask('w', {
      trigger: 'manual',
      input: 'a',
    });
    await t.engine.idle();
    await t.engine.declareDone(t.adapter.last.runId, 'Result');
    t.adapter.last.tryStop();
    await t.engine.idle();
    const detail = t.engine.getTask(id);
    expect(detail.task.id).toBe(id);
    expect(detail.results).toEqual({
      n1: { name: 'Review', result: 'Result' },
    });
    expect(detail.runs).toHaveLength(1);
    expect(() => t.engine.getTask('nope')).toThrow(
      expect.objectContaining({ code: 'NOT_FOUND' }),
    );
  });

  it('finds the active task by node execution ID', async () => {
    t = await createTestEngine({
      workflows: { w: workflow([agentNode('n1'), agentNode('n2')]) },
    });
    const { id } = await t.engine.createTask('w', {
      trigger: 'manual',
      input: 'a',
    });
    await t.engine.idle();
    const run = t.adapter.last.runId;
    expect(t.engine.getTaskByRunId(run).task.id).toBe(id);
    await t.engine.declareDone(run, 'r');
    t.adapter.last.tryStop();
    await t.engine.idle();
    expect(() => t.engine.getTaskByRunId(run)).toThrow(
      expect.objectContaining({ code: 'NOT_FOUND' }),
    );
  });

  it('returns records in reverse order, returns NOT_FOUND for missing tasks', async () => {
    t = await createTestEngine({
      workflows: { w: workflow([agentNode('n1')]) },
    });
    const { id } = await t.engine.createTask('w', {
      trigger: 'manual',
      input: 'a',
    });
    await t.engine.idle();
    const all = await t.engine.getTaskEvents(id);
    expect(
      (await t.engine.getTaskEvents(id, 2)).map((event) => event.seq),
    ).toEqual(all.slice(2).map((event) => event.seq));
    await expect(t.engine.getTaskEvents('nope')).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });
  });
});

describe('settings, agent', () => {
  it('coalesces concurrent usage reads without launching a run or discovering models', async () => {
    const windows = [{ minutes: 300, usedPercent: 12, resetsAt: null }];
    const result = { windows };
    const usage = vi.fn(async () => result);
    const adapter = Object.assign(new FakeAdapter(), { usage });
    const models = vi.spyOn(adapter, 'models');
    t = await createTestEngine({ adapters: [adapter] });
    const read = () => t.engine.getAgentUsage('claude');
    await expect(Promise.all([read(), read()])).resolves.toEqual([
      result,
      result,
    ]);
    expect(usage).toHaveBeenCalledOnce();
    await read();
    expect(usage).toHaveBeenCalledTimes(2);
    expect(models).not.toHaveBeenCalled();
    expect(adapter.runs).toEqual([]);
  });

  it('keeps usage failures local to each agent and discards provider error details', async () => {
    const claude = Object.assign(new FakeAdapter(), {
      usage: vi
        .fn()
        .mockRejectedValueOnce(new Error('Private provider response'))
        .mockRejectedValueOnce(
          new AgentUnavailableError('Missing', 'not-installed'),
        )
        .mockResolvedValueOnce(null),
    });
    t = await createTestEngine({
      adapters: [claude, new FakeAdapter({ id: 'other' })],
    });
    const read = () => t.engine.getAgentUsage('claude');
    expect(await read()).toBeNull();
    expect(await read()).toBeNull();
    expect(await read()).toBeNull();
    expect(await t.engine.getAgentUsage('other')).toBeNull();
    expect(await t.engine.getAgentUsage('absent')).toBeNull();
  });

  it('notifies on setting change, marks invalid values as INVALID', async () => {
    t = await createTestEngine();
    const config = await t.engine.updateConfig({ language: 'en' });
    expect(config.language).toBe('en');
    expect(t.engine.getConfig().language).toBe('en');
    expect(t.stream).toContainEqual({ type: 'config', config });
    await expect(
      t.engine.updateConfig({ maxConcurrentAgents: 0 }),
    ).rejects.toMatchObject({ code: 'INVALID' });
  });

  it('an adapter that cannot query permissions still blocks access to other agent options', async () => {
    const broken = new FakeAdapter({ id: 'broken' });
    broken.permissionModes = () => {
      throw new Error('Configuration error');
    };
    t = await createTestEngine({ adapters: [broken, new FakeAdapter()] });
    expect(await t.engine.listAgents()).toMatchObject([
      {
        id: 'broken',
        permissionModes: [],
        models: [],
        error: {
          code: 'AGENT_DISCOVERY',
          message: 'Configuration error',
          params: { agent: 'broken' },
        },
      },
      {
        id: 'claude',
        permissionModes: [{ id: 'auto' }],
        models: [{ id: 'model-a' }],
      },
    ]);
  });

  it('provides model and permission mode per adapter, attaches reason if model is unavailable', async () => {
    t = await createTestEngine({
      adapters: [
        new FakeAdapter(),
        new FakeAdapter({ id: 'codex', models: new Error('Sign in required') }),
      ],
    });
    expect(await t.engine.listAgents()).toEqual([
      {
        id: 'claude',
        name: 'Mock claude',
        status: 'available',
        supports: { compact: true, stopHook: true },
        models: [{ id: 'model-a', label: 'Model A', default: true }],
        permissionModes: [{ id: 'auto', label: 'Auto', default: true }],
      },
      {
        id: 'codex',
        name: 'Mock codex',
        status: 'error',
        supports: { compact: true, stopHook: true },
        models: [],
        permissionModes: [{ id: 'auto', label: 'Auto', default: true }],
        error: {
          code: 'AGENT_DISCOVERY',
          message: 'Sign in required',
          params: { agent: 'codex' },
        },
      },
    ]);
  });
});

describe('getWorkflowSchema', () => {
  it('copies the JSON schema used for validation', async () => {
    t = await createTestEngine();
    const schema = t.engine.getWorkflowSchema();

    expect(schema).toMatchObject({
      type: 'object',
      required: [
        'version',
        'name',
        'triggers',
        'start',
        'nodes',
        'edges',
        'ui',
      ],
      additionalProperties: false,
    });
    expect(JSON.stringify(schema)).toContain('"agent"');
    schema.required = [];
    expect(t.engine.getWorkflowSchema().required).toContain('version');
  });
});
