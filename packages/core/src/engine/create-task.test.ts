import { afterEach, describe, expect, it } from 'vitest';
import { fixedClock, MemoryWorkflowRepo } from '../test-support/fakes.js';
import {
  createTestEngine,
  kinds,
  type TestEngine,
} from '../test-support/test-engine.js';
import { agentNode, workflow } from '../test-support/workflows.js';
import type { WorkflowDefinition } from '../workflow/types.js';
import { localMinute } from './local-time.js';

let t: TestEngine;
afterEach(async () => {
  await t.cleanup();
});

/** The time indicated by the test clock (2026-12-11T00:00Z) is written in the local time of this computer. */
const MADE_AT = localMinute(new Date('2026-12-11T00:00:00.000Z'));

const inputSchema = {
  type: 'object',
  properties: { pr: { type: 'string' } },
  required: ['pr'],
};

function review(patch: Partial<WorkflowDefinition> = {}): WorkflowDefinition {
  return workflow([agentNode('n1', { name: 'Review' })], {
    name: 'PR review',
    triggers: [
      { id: 'manual', on: 'manual' },
      { id: 'cli', on: 'cli' },
      {
        id: 'cron',
        on: 'cron',
        cron: '0 9 * * *',
        input: { value: 'Scheduled check' },
      },
      { id: 'list', on: 'manual', from: { use: 'test/issues' } },
    ],
    ...patch,
  });
}

describe('createTask', () => {
  it('creates a task with direct input trigger and starts the start node', async () => {
    t = await createTestEngine({ workflows: { review: review() } });
    const task = await t.engine.createTask('review', {
      trigger: 'manual',
      input: 'PR-12 Fix payment\nBody',
    });
    await t.engine.idle();

    expect(task).toMatchObject({
      id: 'task_1',
      workflow: 'review',
      title: `PR review ${MADE_AT}`,
      trigger: { id: 'manual', on: 'manual' },
      input: 'PR-12 Fix payment\nBody',
      createdAt: '2026-12-11T00:00:00.000Z',
    });
    expect(t.task('task_1')).toMatchObject({
      status: 'running',
      current: { run: 'run_1', node: 'n1', nodeName: 'Review', type: 'agent' },
    });
    expect(t.adapter.runs).toHaveLength(1);
    const events = await t.events('task_1');
    // The event records only the trigger. `task.json` holds the input.
    expect(events[0]).toEqual({
      seq: 1,
      at: expect.any(String),
      kind: 'task-created',
      trigger: { id: 'manual', on: 'manual' },
    });
    expect(kinds(events)).toEqual([
      'task-created',
      'node-start',
      'status',
      'prompt',
    ]);
    expect(t.stream).toContainEqual({
      type: 'task',
      task: expect.objectContaining({ id: 'task_1', status: 'queued' }),
    });
  });

  it.each(['interrupt', 'close'] as const)(
    'does not override a previously accepted %s when starting a request before the first node',
    async (action) => {
      t = await createTestEngine({ workflows: { review: review() } });
      let command: Promise<unknown> | undefined;
      const off = t.engine.subscribe((event) => {
        if (
          event.type === 'task' &&
          event.task.status === 'queued' &&
          !event.task.current
        ) {
          off();
          command = t.engine[action](event.task.id);
        }
      });
      const task = await t.engine.createTask('review', { trigger: 'manual' });
      await command;
      await t.engine.idle();
      expect(t.task(task.id)).toMatchObject({
        status: action === 'interrupt' ? 'stopped' : 'finished',
        current: null,
      });
      expect(t.adapter.runs).toHaveLength(0);
      expect(kinds(await t.events(task.id))).not.toContain('node-start');
    },
  );

  it('starts at the first node of the new definition if start changes before node execution', async () => {
    t = await createTestEngine({ workflows: { review: review() } });
    const off = t.engine.subscribe((event) => {
      if (event.type === 'task' && !event.task.current) {
        off();
        t.workflows.edit('review', (definition) => {
          definition.nodes = [agentNode('replacement')];
          definition.start = 'replacement';
        });
      }
    });
    const task = await t.engine.createTask('review', { trigger: 'manual' });
    await t.engine.idle();
    expect(t.task(task.id)).toMatchObject({
      status: 'running',
      current: { node: 'replacement' },
    });
  });

  it('returns NOT_FOUND for a non-existent workflow and INVALID for a read-only workflow', async () => {
    t = await createTestEngine({ workflows: { review: review() } });
    t.workflows.breakFile('broken', 'Broken');
    await expect(
      t.engine.createTask('nope', { trigger: 'manual' }),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await expect(
      t.engine.createTask('broken', { trigger: 'manual' }),
    ).rejects.toMatchObject({
      code: 'INVALID',
      message: expect.stringContaining('Broken'),
    });
    expect(t.tasks.list()).toEqual([]);
  });

  it('returns NOT_FOUND for a non-existent trigger and FORBIDDEN for a trigger not available on screen', async () => {
    t = await createTestEngine({ workflows: { review: review() } });
    await expect(
      t.engine.createTask('review', { trigger: 'nope' }),
    ).rejects.toMatchObject({
      code: 'NOT_FOUND',
      message: 'Trigger not found: nope',
    });
    for (const trigger of ['cli', 'cron']) {
      await expect(
        t.engine.createTask('review', { trigger, input: 'x' }),
      ).rejects.toMatchObject({
        name: 'EngineError',
        code: 'FORBIDDEN',
        message: `Cannot invoke trigger ${trigger} (${trigger}) from the UI.`,
      });
    }
    expect(t.tasks.list()).toEqual([]);
  });

  describe('input', () => {
    it('validates input schema and returns INVALID with the error location if invalid', async () => {
      t = await createTestEngine({
        workflows: { review: review({ input: inputSchema }) },
      });
      await expect(
        t.engine.createTask('review', { trigger: 'manual', input: { pr: 3 } }),
      ).rejects.toMatchObject({
        code: 'INVALID',
        message: expect.stringContaining('/pr'),
      });
      await expect(
        t.engine.createTask('review', { trigger: 'manual' }),
      ).rejects.toMatchObject({ code: 'INVALID' });

      const task = await t.engine.createTask('review', {
        trigger: 'manual',
        input: { pr: 'https://pr/7', note: 'Memo' },
      });
      expect(task.input).toEqual({ pr: 'https://pr/7', note: 'Memo' });
    });

    it('if no input schema, input is text', async () => {
      t = await createTestEngine({ workflows: { review: review() } });
      const object = await t.engine.createTask('review', {
        trigger: 'manual',
        input: { pr: 1 },
      });
      const missing = await t.engine.createTask('review', {
        trigger: 'manual',
      });
      const nil = await t.engine.createTask('review', {
        trigger: 'manual',
        input: null,
      });
      expect(object.input).toBe('{"pr":1}');
      expect(missing.input).toBe('');
      expect(nil.input).toBe('');
    });
  });

  describe('selects from the list', () => {
    it('finds an item from the last retrieved list and creates data from it', async () => {
      t = await createTestEngine({
        workflows: { review: review({ input: inputSchema }) },
      });
      await t.deps.lists.set('review', 'list', {
        items: [
          { id: 'PR-9', title: 'Clean logs', data: { pr: 'https://pr/9' } },
        ],
        fetchedAt: '2026-12-10T00:00:00.000Z',
      });
      const task = await t.engine.createTask('review', {
        trigger: 'list',
        items: ['PR-9'],
      });
      // The item's title is the name displayed in the list, not the task's title.
      expect(task).toMatchObject({
        title: `PR review ${MADE_AT}`,
        input: { pr: 'https://pr/9' },
        trigger: {
          id: 'list',
          on: 'manual',
          selection: { mode: 'each', ids: ['PR-9'] },
        },
      });
    });

    it('connects item data from trigger to workflow input', async () => {
      t = await createTestEngine({
        workflows: {
          review: review({
            input: inputSchema,
            triggers: [
              {
                id: 'list',
                on: 'manual',
                from: { use: 'test/issues' },
                inputs: { pr: 'item.url' },
              },
            ],
          }),
        },
      });
      await t.deps.lists.set('review', 'list', {
        items: [
          {
            id: 'YC-1',
            title: 'Issue',
            data: { key: 'YC-1', url: 'https://jira/YC-1' },
          },
        ],
        fetchedAt: '2026-12-10T00:00:00.000Z',
      });
      const task = await t.engine.createTask('review', {
        trigger: 'list',
        items: ['YC-1'],
      });
      expect(task.input).toEqual({ pr: 'https://jira/YC-1' });
    });

    it('keeps selection from definition value without fetching list', async () => {
      t = await createTestEngine({
        workflows: {
          review: review({
            triggers: [
              { id: 'list', on: 'manual', from: { values: ['web', 'api'] } },
            ],
          }),
        },
      });
      const task = await t.engine.createTask('review', {
        trigger: 'list',
        items: ['api'],
      });
      expect(task).toMatchObject({
        input: 'api',
        trigger: {
          id: 'list',
          on: 'manual',
          selection: { mode: 'each', ids: ['api'] },
        },
      });
    });

    it('allows selecting item from list in cron-based workflow', async () => {
      t = await createTestEngine({
        workflows: {
          review: review({
            triggers: [
              {
                id: 'daily',
                on: 'cron',
                cron: '0 9 * * *',
                from: { values: ['web'] },
              },
            ],
          }),
        },
      });
      const task = await t.engine.createTask('review', {
        trigger: 'daily',
        items: ['web'],
      });
      expect(task.trigger).toEqual({
        id: 'daily',
        on: 'cron',
        selection: { mode: 'each', ids: ['web'] },
      });
    });

    it('keeps only one ID per task or combines direct input and list selection', async () => {
      t = await createTestEngine({ workflows: { review: review() } });
      for (const request of [
        { trigger: 'list', items: ['a', 'b'] },
        { trigger: 'list', items: ['a'], input: 'Different value' },
        { trigger: 'manual', items: ['a'] },
      ])
        await expect(
          t.engine.createTask('review', request),
        ).rejects.toMatchObject({ code: 'INVALID' });
      expect(t.tasks.list()).toEqual([]);
    });

    it('returns INVALID for an empty selection and NOT_FOUND for missing items', async () => {
      t = await createTestEngine({ workflows: { review: review() } });
      await expect(
        t.engine.createTask('review', { trigger: 'list' }),
      ).rejects.toMatchObject({
        name: 'EngineError',
        code: 'INVALID',
        message: 'Select an item to create a task.',
      });
      await expect(
        t.engine.createTask('review', { trigger: 'list', items: ['PR-1'] }),
      ).rejects.toMatchObject({
        name: 'EngineError',
        code: 'NOT_FOUND',
        message: 'Item PR-1 is missing from the last fetched list.',
      });
      expect(t.tasks.list()).toEqual([]);
    });
  });

  describe('keeps title', () => {
    it('keeps workflow name and local time of creation', async () => {
      const clock = fixedClock('2026-12-13T06:52:30.000Z');
      t = await createTestEngine({
        workflows: { review: review({ input: inputSchema }) },
        clock,
      });
      await t.deps.lists.set('review', 'list', {
        items: [
          { id: 'PR-9', title: 'Clean logs', data: { pr: 'https://pr/9' } },
        ],
        fetchedAt: '2026-12-10T00:00:00.000Z',
      });
      const manual = await t.engine.createTask('review', {
        trigger: 'manual',
        input: { pr: 'https://pr/7' },
      });
      clock.advance(60_000);
      const cli = await t.engine.triggerByCli('review', { pr: 'https://pr/8' });
      clock.advance(60_000);
      const item = await t.engine.createTask('review', {
        trigger: 'list',
        items: ['PR-9'],
      });

      const at = (iso: string) => `PR review ${localMinute(new Date(iso))}`;
      expect([manual.title, cli.title, item.title]).toEqual([
        at('2026-12-13T06:52:30.000Z'),
        at('2026-12-13T06:53:30.000Z'),
        at('2026-12-13T06:54:30.000Z'),
      ]);
    });

    it('keeps cron task naming rule consistent', async () => {
      t = await createTestEngine({ workflows: { review: review() } });
      t.cron.fire('review/cron');
      await t.engine.idle();
      expect(t.tasks.list().map((task) => task.title)).toEqual([
        `PR review ${MADE_AT}`,
      ]);
    });

    it('keeps existing task title even after changing workflow name', async () => {
      t = await createTestEngine({ workflows: { review: review() } });
      const before = await t.engine.createTask('review', { trigger: 'manual' });
      t.workflows.edit('review', (definition) => {
        definition.name = 'Code review';
      });
      const after = await t.engine.createTask('review', { trigger: 'manual' });
      await t.engine.idle();

      expect(t.task(before.id).title).toBe(`PR review ${MADE_AT}`);
      expect(after.title).toBe(`Code review ${MADE_AT}`);
    });

    it('keeps workflow ID if workflow name is empty', async () => {
      t = await createTestEngine({
        workflows: { review: review({ name: '' }) },
      });
      const task = await t.engine.createTask('review', { trigger: 'manual' });
      expect(task.title).toBe(`review ${MADE_AT}`);
    });
  });

  it('keeps tasks independent so one task failure does not affect others', async () => {
    t = await createTestEngine({
      workflows: {
        review: review(),
        other: workflow([agentNode('n1', { agent: 'missing' })]),
      },
    });
    await t.engine.createTask('other', { trigger: 'manual', input: 'a' });
    await t.engine.createTask('review', { trigger: 'manual', input: 'b' });
    await t.engine.idle();
    expect(t.task('task_1')).toMatchObject({
      status: 'stopped',
      reason: 'error',
    });
    expect(t.task('task_2').status).toBe('running');
  });
});

describe('triggerByCli', () => {
  it('creates a task via CLI trigger call', async () => {
    t = await createTestEngine({ workflows: { review: review() } });
    const task = await t.engine.triggerByCli('review', 'PR-3');
    expect(task.trigger).toEqual({ id: 'cli', on: 'cli' });
    expect(task.input).toBe('PR-3');
  });

  it('returns FORBIDDEN when no CLI trigger exists', async () => {
    t = await createTestEngine({
      workflows: {
        review: review({ triggers: [{ id: 'manual', on: 'manual' }] }),
      },
    });
    await expect(t.engine.triggerByCli('review', 'x')).rejects.toMatchObject({
      code: 'FORBIDDEN',
      message: 'Workflow review has no CLI trigger.',
    });
    await expect(t.engine.triggerByCli('nope', 'x')).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });
  });
});

describe('Cron', () => {
  it('activates all readable workflow periodic triggers on startup', async () => {
    const workflows = new MemoryWorkflowRepo({
      review: review(),
      daily: workflow([agentNode('n1')], {
        triggers: [
          { id: 'a', on: 'cron', cron: '0 1 * * *' },
          { id: 'b', on: 'cron', cron: '0 2 * * *' },
        ],
      }),
    });
    workflows.breakFile('broken');
    t = await createTestEngine({ workflows });
    expect(t.cron.entries).toEqual([
      { key: 'daily/a', cron: '0 1 * * *' },
      { key: 'daily/b', cron: '0 2 * * *' },
      { key: 'review/cron', cron: '0 9 * * *' },
    ]);
  });

  it('creates a task with inputs defined in the trigger when period arrives', async () => {
    t = await createTestEngine({ workflows: { review: review() } });
    t.workflows.edit('review', (definition) => {
      const trigger = definition.triggers.find((item) => item.id === 'cron');
      if (trigger) trigger.input = { value: 'Updated input' };
    });
    t.cron.fire('review/cron');
    await t.engine.idle();
    expect(t.tasks.list()).toMatchObject([
      { trigger: { id: 'cron', on: 'cron' }, input: 'Updated input' },
    ]);
  });

  it('leaves a task uncreated when trigger is gone or fails', async () => {
    t = await createTestEngine({
      workflows: { review: review({ input: inputSchema }) },
    });
    t.cron.fire('review/cron');
    t.cron.fire('review/gone');
    // If, after defining a schedule, the same ID is changed from a Cron to a trigger in the definition file.
    t.cron.fire('review/manual');
    t.cron.fire('nope/cron');
    await t.engine.idle();
    expect(t.tasks.list()).toEqual([]);
    expect(t.logs).toEqual([
      {
        message: 'Cron job review/cron could not create a task.',
        error: expect.objectContaining({ code: 'INVALID' }),
      },
    ]);
  });
});
