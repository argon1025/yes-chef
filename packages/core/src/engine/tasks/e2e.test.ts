import { prompts } from '../../prompts/index.js';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { PluginNodeArgs } from '../../plugins/types.js';
import { testPlugin, type FakePlugin } from '../../test-support/fakes.js';
import {
  createTestEngine,
  kinds,
  type TestEngine,
} from '../../test-support/test-engine.js';
import {
  agentNode,
  composeNode,
  conditionNode,
  pluginNode,
  workflow,
} from '../../test-support/workflows.js';
import type { WorkflowDefinition } from '@yes-chef/workflow';
import { localMinute } from '../local-time.js';

let t: TestEngine;
afterEach(async () => {
  await t.cleanup();
});

/** Telegram plugin that keeps sent messages */
let sent: PluginNodeArgs[];
beforeEach(() => {
  sent = [];
});
const telegram = (): FakePlugin => ({
  id: 'telegram',
  profiles: {
    bot: {
      name: 'Bot',
      schema: {
        type: 'object',
        properties: { token: { type: 'string', format: 'password' } },
        required: ['token'],
      },
    },
  },
  nodes: {
    send: {
      name: 'Send to Telegram',
      profile: 'bot',
      input: {
        type: 'object',
        properties: {
          message: { type: 'string' },
          detail: { type: 'string' },
        },
        required: ['message'],
      },
      output: { type: 'string' },
      execute: (args) => {
        sent.push(args);
        return 'Sent';
      },
    },
  },
});

/** Workflow engine with both Telegram and bot plugin profiles (`profile_1`) */
async function openReview(): Promise<TestEngine> {
  t = await createTestEngine({
    workflows: { review: prReview },
    plugins: [testPlugin(), telegram()],
  });
  await t.engine.createProfile({
    plugin: 'telegram',
    type: 'bot',
    name: 'Team bot',
    values: { token: 's3cret-token' },
  });
  return t;
}

/** Review → Is it a PR? → (True) Edit → Report, (False) Report */
const prReview: WorkflowDefinition = {
  version: 1,
  ui: { icon: { name: 'workflow', color: 'grey' } },
  name: 'PR review',
  input: {
    type: 'object',
    properties: { pr: { type: 'string' } },
    required: ['pr'],
  },
  triggers: [{ id: 't1', on: 'manual' }],
  start: 'n1',
  nodes: [
    agentNode('n1', {
      name: 'Review',
      prompt: 'Review this PR',
      output: {
        type: 'object',
        properties: { mine: { type: 'boolean' }, summary: { type: 'string' } },
        required: ['mine', 'summary'],
      },
    }),
    conditionNode('n2', 'n1.mine', true, { name: 'Is this my PR?' }),
    agentNode('n3', {
      name: 'Fix',
      prompt: 'Apply feedback',
      session: { mode: 'continue', from: 'n1', compact: true },
    }),
    pluginNode('n4', 'telegram/send', {
      name: 'Report',
      profile: 'profile_1',
      inputs: { message: 'n1.summary', detail: 'n3' },
    }),
  ],
  edges: [
    { from: 'n1', to: 'n2' },
    { from: 'n2', when: 'match', to: 'n3' },
    { from: 'n2', when: 'default', to: 'n4' },
    { from: 'n3', to: 'n4' },
  ],
};

describe('keeps four-node workflow', () => {
  it('keeps passing results between nodes from trigger to end', async () => {
    await openReview();

    const { id } = await t.engine.createTask('review', {
      trigger: 't1',
      input: { pr: 'https://example.com/pr/12' },
    });
    await t.engine.idle();
    expect(t.task(id)).toMatchObject({
      title: `PR review ${localMinute(new Date('2026-12-11T00:00:00.000Z'))}`,
      status: 'running',
      current: { node: 'n1' },
    });

    // Review: In a new session, declares completion according to the output schema
    const review = t.adapter.last;
    expect(review.options.resumeSessionId).toBeUndefined();
    review.session('S-review');
    review.text('Review complete.');
    await expect(
      t.engine.declareDone(review.runId, '{"mine": true}'),
    ).rejects.toMatchObject({
      code: 'INVALID',
      diagnostic: { code: 'OUTPUT_SCHEMA' },
    });
    await expect(
      t.engine.declareDone(
        review.runId,
        '{"mine": true, "summary": "Race in retry logic"}',
      ),
    ).resolves.toEqual({ ok: true });
    expect(review.tryStop()).toBeNull();
    await t.engine.idle();

    // If condition is true, proceeds to edit node. Reduces the review session and continues
    const fix = t.adapter.last;
    expect(fix).not.toBe(review);
    expect(review.closed).toBe(true);
    expect(fix.options.resumeSessionId).toBe('S-review');
    expect(fix.compacts).toBe(1);
    expect(fix.sent).toEqual([
      prompts.nodeStart({
        input: { pr: 'https://example.com/pr/12' },
        previous: {
          node: 'Review',
          result: { mine: true, summary: 'Race in retry logic' },
        },
        prompt: 'Apply feedback',
      }),
    ]);
    await t.engine.declareDone(fix.runId, 'Fixed the race\n');
    fix.tryStop();
    await t.engine.idle();

    // Report: Connects results from previous nodes and passes values along with plugin profile to the plugin, then
    // completes the task
    expect(sent).toEqual([
      {
        input: {
          message: 'Race in retry logic',
          detail: 'Fixed the race',
        },
        profile: { token: 's3cret-token' },
      },
    ]);
    expect(t.task(id)).toMatchObject({
      status: 'finished',
      reason: 'done',
      current: { node: 'n4', done: true },
    });
    expect(
      t.tasks.runs(id).map((run) => [run.node, run.status, run.session]),
    ).toEqual([
      ['n1', 'done', 'S-review'],
      ['n2', 'done', undefined],
      ['n3', 'done', 'S-review'],
      ['n4', 'done', undefined],
    ]);
    // Condition node does not generate results, so it's absent from the results list
    expect(t.engine.getTask(id).results).toEqual({
      n1: {
        name: 'Review',
        result: { mine: true, summary: 'Race in retry logic' },
      },
      n3: { name: 'Fix', result: 'Fixed the race' },
      n4: { name: 'Report', result: 'Sent' },
    });

    const events = await t.events(id);
    expect(kinds(events)).toEqual([
      'task-created',
      'node-start',
      'status',
      'prompt',
      'text',
      'declare-rejected',
      'declared',
      'turn-end',
      'node-end',
      'node-start',
      'switch',
      'node-end',
      'node-start',
      'prompt',
      'declared',
      'turn-end',
      'node-end',
      'node-start',
      'plugin-start',
      'plugin-end',
      'node-end',
      'status',
    ]);
    expect(events.map((event) => event.seq)).toEqual(
      events.map((_, index) => index + 1),
    );
    // The continuity of nodes sharing the same session ID is visible on the screen
    expect(
      events
        .filter(
          (event) => event.kind === 'node-start' && event.type === 'agent',
        )
        .map((event) => event.session),
    ).toEqual([undefined, 'S-review']);
    expect(t.osNotices).toEqual([]);
    expect(JSON.stringify(events)).not.toContain('s3cret-token');
  });

  it('skips modifications if condition is false and stops when unable to find value of unexecuted nodes in report', async () => {
    await openReview();
    const { id } = await t.engine.createTask('review', {
      trigger: 't1',
      input: { pr: 'x' },
    });
    await t.engine.idle();
    await t.engine.declareDone(
      t.adapter.last.runId,
      '{"mine": false, "summary": "Another PR"}',
    );
    t.adapter.last.tryStop();
    await t.engine.idle();
    expect(t.adapter.runs).toHaveLength(1);
    expect(t.task(id)).toMatchObject({
      status: 'stopped',
      reason: 'error',
      current: { node: 'n4' },
      error: {
        code: 'INPUT_BINDING',
        params: {
          field: 'detail',
          cause: { code: 'REF_NOT_RUN', params: { node: 'Fix', ref: 'Fix' } },
        },
        message:
          'Input "detail": Reference "Fix" has no value because node "Fix" has not run.',
      },
    });
    expect(sent).toEqual([]);
  });

  it('resumes from the same data folder when restarted', async () => {
    await openReview();
    const { id } = await t.engine.createTask('review', {
      trigger: 't1',
      input: { pr: 'x' },
    });
    await t.engine.idle();
    const review = t.adapter.last;
    review.session('S-review');
    await t.engine.declareDone(
      review.runId,
      '{"mine": true, "summary": "Summary"}',
    );
    review.tryStop();
    await t.engine.idle();
    // After the edit node asks a question and pauses, the app shuts down
    const fix = t.adapter.last;
    await t.engine.declareAsk(fix.runId);
    fix.tryStop();
    await t.engine.idle();
    expect(t.task(id)).toMatchObject({
      status: 'action-required',
      reason: 'question',
    });

    t = await t.restart();
    expect(t.task(id)).toMatchObject({
      status: 'action-required',
      reason: 'question',
      current: { node: 'n3', session: 'S-review' },
    });
    expect(t.engine.getTask(id).results['n1']!.result).toEqual({
      mine: true,
      summary: 'Summary',
    });

    await t.engine.sendMessage(
      id,
      t.task(id).current?.run ?? 'gone',
      'Please fix it as suggested',
    );
    const resumed = t.adapter.last;
    expect(resumed.options.resumeSessionId).toBe('S-review');
    expect(resumed.runId).toBe(fix.runId);
    await t.engine.declareDone(resumed.runId, 'Fixed');
    resumed.tryStop();
    await t.engine.idle();
    expect(t.task(id)).toMatchObject({ status: 'finished', reason: 'done' });
    expect(sent.map((args) => args.input)).toEqual([
      { message: 'Summary', detail: 'Fixed' },
    ]);
    // Even after reopening, the record number continues sequentially
    const seqs = (await t.events(id)).map((event) => event.seq);
    expect(seqs).toEqual(seqs.map((_, index) => index + 1));
  });
});

describe('tracks state changes', () => {
  it('sends tasks whenever state changes and logs state history', async () => {
    t = await createTestEngine({
      workflows: {
        w: workflow([
          agentNode('n1'),
          composeNode(),
          {
            type: 'end',
            id: 'end',
            name: 'End',
            outcome: 'done',
            result: 'check',
          },
        ]),
      },
    });
    const { id } = await t.engine.createTask('w', {
      trigger: 'manual',
      input: 'x',
    });
    await t.engine.idle();
    await t.engine.declareDone(t.adapter.last.runId, 'r');
    t.adapter.last.tryStop();
    await t.engine.idle();
    await t.engine.submitComposition(id, t.task(id).current!.run, {
      ref: {
        runID: t.tasks.runs(id).findLast((r) => r.result !== undefined)!.run,
        path: '',
      },
    });
    await t.engine.idle();
    const statuses = (await t.events(id)).flatMap((event) =>
      event.kind === 'status' ? [[event.status, event.reason]] : [],
    );
    expect(statuses).toEqual([
      ['running', undefined],
      ['action-required', 'question'],
      ['running', undefined],
      ['finished', 'done'],
    ]);
    const streamed = t.stream.flatMap((event) =>
      event.type === 'task' ? [event.task.status] : [],
    );
    expect(streamed).toEqual(
      expect.arrayContaining([
        'queued',
        'running',
        'action-required',
        'finished',
      ]),
    );
  });
});

describe('idle', () => {
  it('tasks waiting for user or agent events are not counted as in progress', async () => {
    t = await createTestEngine({
      workflows: { w: workflow([agentNode('n1')]) },
      config: { maxConcurrentAgents: 1 },
    });
    await t.engine.createTask('w', { trigger: 'manual', input: 'a' });
    await t.engine.createTask('w', { trigger: 'manual', input: 'b' });
    t.adapter.last.requestApproval('a1', 'Bash');
    await expect(t.engine.idle()).resolves.toBeUndefined();
    expect(t.task('task_1')).toMatchObject({
      status: 'action-required',
      reason: 'approval',
    });
    expect(t.task('task_2').status).toBe('queued');
  });
});
