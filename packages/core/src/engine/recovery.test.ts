import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { PluginContext } from '../plugins/types.js';
import { prompts } from '../prompts/index.js';
import type { TaskRecord } from '../records.js';
import { testPlugin } from '../test-support/fakes.js';
import {
  createTestEngine,
  deferred,
  type TestEngine,
} from '../test-support/test-engine.js';
import { agentNode, pluginNode, workflow } from '../test-support/workflows.js';

const ko = prompts('ko');
let t: TestEngine;
afterEach(async () => {
  await t.cleanup();
});

const flow = () =>
  workflow([agentNode('n1'), agentNode('n2', { pauseAfter: true })]);

async function create(input: string): Promise<string> {
  const task = await t.engine.createTask('w', { trigger: 'manual', input });
  await t.engine.idle();
  return task.id;
}

describe('turns back on', () => {
  it('marks and notifies paused or pending tasks as interrupted', async () => {
    t = await createTestEngine({
      workflows: { w: flow() },
      config: { maxConcurrentAgents: 2 },
    });
    const running = await create('running');
    t.adapter.last.session('S-run');
    const approval = await create('approval');
    t.adapter.last.session('S-approval');
    t.adapter.last.requestApproval('a1', 'Bash');
    const queued = await create('queued');
    await t.engine.idle();
    expect(t.task(approval)).toMatchObject({
      status: 'action-required',
      reason: 'approval',
    });
    expect(t.task(queued).status).toBe('queued');
    const before = t.adapter.runs;

    t = await t.restart();
    expect(before.every((run) => run.closed)).toBe(true);
    for (const id of [running, approval, queued]) {
      expect(t.task(id)).toMatchObject({
        status: 'stopped',
        reason: 'interrupted',
        message: ko.reason.interruptedByExit(),
      });
      expect((await t.events(id)).at(-1)).toMatchObject({
        kind: 'status',
        status: 'stopped',
        reason: 'interrupted',
      });
    }
    expect(t.task(approval).current!.approval).toBeUndefined();
    expect(t.task(running).current!.session).toBe('S-run');
    expect(t.osNotices).toEqual([]);
    expect(t.adapter.runs).toEqual([]);
  });

  it('keeps tasks as is if interrupted or errored without declaration', async () => {
    t = await createTestEngine({
      workflows: { w: flow() },
      config: { maxConcurrentAgents: 5 },
    });
    const asking = await create('asking');
    t.adapter.last.session('S1');
    await t.engine.declareAsk(t.adapter.last.runId);
    t.adapter.last.tryStop();
    const failed = await create('error');
    t.adapter.last.turnFailed('Limit');
    await t.engine.idle();

    t = await t.restart();
    expect(t.task(asking)).toMatchObject({
      status: 'action-required',
      reason: 'question',
    });
    expect(t.task(failed)).toMatchObject({
      status: 'stopped',
      reason: 'error',
    });

    await t.engine.sendMessage(asking, 'Here is my answer');
    const next = t.adapter.last;
    expect(next.runId).toBe(t.task(asking).current!.run);
    expect(next.options.resumeSessionId).toBe('S1');
    await t.engine.declareDone(next.runId, 'Result');
    next.tryStop();
    await t.engine.idle();
    expect(t.task(asking).current!.node).toBe('n2');
    expect(t.tasks.runs(asking)).toMatchObject([
      { node: 'n1', status: 'done', result: 'Result', session: 'S1' },
    ]);
  });

  it('preserves result if turned off before turn ends and waits for confirmation before next node', async () => {
    t = await createTestEngine({ workflows: { w: flow() } });
    const id = await create('x');
    t.adapter.last.session('S1');
    await t.engine.declareDone(t.adapter.last.runId, 'Result');
    await t.engine.idle();
    expect(t.task(id).status).toBe('running');

    t = await t.restart();
    await t.engine.idle();
    expect(t.tasks.runs(id)).toMatchObject([
      { node: 'n1', status: 'done', result: 'Result', session: 'S1' },
    ]);
    expect(t.task(id)).toMatchObject({
      status: 'action-required',
      reason: 'review',
      current: { node: 'n1', done: true },
    });
    expect(t.adapter.runs).toHaveLength(0);
    await t.engine.proceed(id);
    expect(t.task(id)).toMatchObject({
      status: 'running',
      current: { node: 'n2' },
    });
    expect(t.task(id).current!.declared).toBeUndefined();
    expect(t.adapter.last.runId).toBe(t.task(id).current!.run);
  });

  it("returns the last node's completion as task completion without subsequent actions", async () => {
    t = await createTestEngine({
      workflows: { w: workflow([agentNode('n1')]) },
    });
    const id = await create('x');
    await t.engine.declareDone(t.adapter.last.runId, 'Result');
    await t.engine.idle();
    t = await t.restart();
    await t.engine.idle();
    expect(t.task(id)).toMatchObject({ status: 'finished', reason: 'done' });
    expect(t.tasks.runs(id)).toMatchObject([
      { node: 'n1', status: 'done', result: 'Result' },
    ]);
    expect(t.adapter.runs).toHaveLength(0);
  });

  it('keeps a paused node in confirmation state after completion and session restart', async () => {
    t = await createTestEngine({
      workflows: { w: workflow([agentNode('n1', { pauseAfter: true })]) },
    });
    const id = await create('x');
    await t.engine.declareDone(t.adapter.last.runId, 'Result');
    await t.engine.idle();

    t = await t.restart();
    await t.engine.idle();
    expect(t.task(id)).toMatchObject({
      status: 'action-required',
      reason: 'review',
    });
    expect(t.adapter.runs).toEqual([]);
  });

  it('keeps a question in progress until user confirmation if interrupted before turn end', async () => {
    t = await createTestEngine({ workflows: { w: flow() } });
    const id = await create('x');
    t.adapter.last.session('S1');
    await t.engine.declareAsk(t.adapter.last.runId);
    await t.engine.idle();

    t = await t.restart();
    await t.engine.idle();
    expect(t.task(id)).toMatchObject({
      status: 'action-required',
      reason: 'question',
    });
    expect(t.task(id).current!.declared).toBeUndefined();
    expect(t.osNotices).toMatchObject([{ taskId: id }]);
    expect(t.adapter.runs).toEqual([]);

    await t.engine.sendMessage(id, 'Here is my answer');
    expect(t.adapter.last.options.resumeSessionId).toBe('S1');
  });

  it('does not retain previous declarations if user interrupts and resumes turn', async () => {
    t = await createTestEngine({ workflows: { w: flow() } });
    const id = await create('x');
    t.adapter.last.session('S1');
    await t.engine.declareDone(t.adapter.last.runId, 'Old result');
    await t.engine.interrupt(id);
    await t.engine.resume(id);
    await t.engine.idle();
    expect(t.task(id).status).toBe('running');

    t = await t.restart();
    await t.engine.idle();
    expect(t.task(id)).toMatchObject({
      status: 'stopped',
      reason: 'interrupted',
    });
    expect(t.tasks.runs(id)).toEqual([]);
  });

  it('keeps a node in stopped state if interrupted while awaiting approval', async () => {
    t = await createTestEngine({ workflows: { w: flow() } });
    const id = await create('x');
    await t.engine.declareDone(t.adapter.last.runId, 'Result');
    t.adapter.last.requestApproval('a1', 'Bash');
    await t.engine.idle();
    expect(t.task(id)).toMatchObject({
      status: 'action-required',
      reason: 'approval',
    });

    t = await t.restart();
    await t.engine.idle();
    expect(t.task(id)).toMatchObject({
      status: 'stopped',
      reason: 'interrupted',
    });
    expect(t.task(id).current!.declared).toBeUndefined();
    expect(t.tasks.runs(id)).toEqual([]);
  });

  it('keeps a stopped task from continuing on its own and resumes in the same session', async () => {
    t = await createTestEngine({ workflows: { w: flow() } });
    const id = await create('x');
    t.adapter.last.session('S1');
    await t.engine.idle();
    const run = t.task(id).current!.run;

    t = await t.restart();
    expect(t.adapter.runs).toEqual([]);
    await t.engine.resume(id);
    expect(t.adapter.last.runId).toBe(run);
    expect(t.adapter.last.options.resumeSessionId).toBe('S1');
    expect(t.adapter.last.sent).toEqual([ko.resume()]);
  });

  it('keeps a node in stopped state during plugin execution and restarts on resume', async () => {
    const pending = deferred<never>();
    let first: PluginContext | undefined;
    t = await createTestEngine({
      workflows: { w: workflow([pluginNode('s1', 'test/slow')]) },
      plugins: [
        testPlugin({
          nodes: {
            slow: {
              execute: (_args, ctx) => {
                if (first) return { ok: true };
                first = ctx;
                return pending.promise;
              },
            },
          },
        }),
      ],
    });
    const id = await create('x');

    t = await t.restart();
    expect(first?.signal.aborted).toBe(true);
    expect(t.task(id)).toMatchObject({
      status: 'stopped',
      reason: 'interrupted',
    });
    await t.engine.resume(id);
    await t.engine.idle();
    expect(t.task(id)).toMatchObject({ status: 'finished', reason: 'done' });
    expect(t.tasks.runs(id).map((run) => run.status)).toEqual([
      'cancelled',
      'done',
    ]);
  });

  it('resumes an old task without progress cost or event and continues from there', async () => {
    t = await createTestEngine({ workflows: { w: flow() } });
    const id = await create('old');
    t.adapter.last.session('S1');
    t.adapter.last.text('I will take a look');
    await t.engine.idle();
    // Store a new task.json, excluding the previously assigned value, similar to the prior version.
    const file = join(t.taskDir(id), 'task.json');
    const saved = JSON.parse(await readFile(file, 'utf8')) as TaskRecord;
    const { progress, costUsd, last, ...old } = saved;
    expect(progress).toBeDefined();
    expect(last).toBeDefined();
    expect(costUsd).toBeUndefined();
    await writeFile(file, JSON.stringify(old));

    t = await t.restart();
    expect(t.task(id)).toMatchObject({
      status: 'stopped',
      reason: 'interrupted',
    });
    expect(t.task(id)).not.toHaveProperty('progress');
    expect(t.task(id)).not.toHaveProperty('last');

    await t.engine.resume(id);
    await t.engine.idle();
    const run = t.adapter.last;
    expect(run.options.resumeSessionId).toBe('S1');
    await t.engine.declareDone(run.runId, 'Result');
    run.tryStop(0.5);
    await t.engine.idle();
    // Since no record of accumulated values exists, the session cost up to that point is calculated all at once.
    expect(t.task(id)).toMatchObject({
      costUsd: 0.5,
      current: { node: 'n2' },
      progress: { done: 1, total: 2 },
    });
    expect(t.tasks.runs(id)).toMatchObject([
      { node: 'n1', status: 'done', costUsd: 0.5, sessionCostUsd: 0.5 },
    ]);
  });

  it('keeps task waiting for external response paused and skips requests and polling until resumed', async () => {
    let executed = 0;
    let polled = 0;
    t = await createTestEngine({
      workflows: { w: workflow([pluginNode('s1', 'test/wait')]) },
      plugins: [
        testPlugin({
          nodes: {
            wait: {
              execute: () => ({ round: ++executed }),
              poll: ({ state }) => {
                polled += 1;
                return polled === 1
                  ? { done: false }
                  : { done: true, result: state };
              },
              pollIntervalSeconds: 60,
            },
          },
        }),
      ],
    });
    const id = await create('waiting');
    expect(t.task(id).status).toBe('waiting');
    t = await t.restart();
    await t.engine.idle();
    expect(t.task(id)).toMatchObject({
      status: 'stopped',
      reason: 'interrupted',
      current: { state: { round: 1 } },
    });
    expect(polled).toBe(0);
    expect(executed).toBe(1);
    expect(t.osNotices).toEqual([]);
  });

  it('returns after completion without receiving events and finishes pending writes', async () => {
    t = await createTestEngine({ workflows: { w: flow() } });
    const id = await create('x');
    const run = t.adapter.last;
    await t.engine.stop();
    run.text('Text after shutdown');
    run.turnEnd();
    await t.engine.idle();
    expect(t.task(id).status).toBe('running');
    expect((await t.events(id)).some((event) => event.kind === 'text')).toBe(
      false,
    );
    expect(t.cron.stops).toBe(1);
  });
});
