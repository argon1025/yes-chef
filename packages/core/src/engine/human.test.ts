import { afterEach, describe, expect, it } from 'vitest';
import { prompts } from '../prompts/index.js';
import type { PluginContext } from '../plugins/types.js';
import { FakeAdapter } from '../test-support/fake-adapter.js';
import { testPlugin } from '../test-support/fakes.js';
import {
  createTestEngine,
  deferred,
  kinds,
  type TestEngine,
  type TestEngineOptions,
} from '../test-support/test-engine.js';
import {
  agentNode,
  conditionNode,
  pluginNode,
  workflow,
} from '../test-support/workflows.js';
import type { WorkflowDefinition } from '../workflow/types.js';

const ko = prompts('ko');
let t: TestEngine;
afterEach(async () => {
  await t.cleanup();
});

async function open(
  definition: WorkflowDefinition,
  options: TestEngineOptions = {},
): Promise<string> {
  t = await createTestEngine({ workflows: { w: definition }, ...options });
  const task = await t.engine.createTask('w', {
    trigger: 'manual',
    input: 'x',
  });
  await t.engine.idle();
  return task.id;
}

const two = () => workflow([agentNode('n1'), agentNode('n2')]);

async function ask(sessionId = 'S1'): Promise<void> {
  const run = t.adapter.last;
  run.session(sessionId);
  await t.engine.declareAsk(run.runId);
  run.tryStop();
  await t.engine.idle();
}

async function finish(result = 'r'): Promise<void> {
  const run = t.adapter.last;
  await t.engine.declareDone(run.runId, result);
  run.tryStop();
  await t.engine.idle();
}

describe('sendMessage', () => {
  it('returns the task to an active process', async () => {
    const id = await open(two());
    const task = await t.engine.sendMessage(
      id,
      'Review this too',
      'Display text',
    );
    expect(task.status).toBe('running');
    expect(t.adapter.runs).toHaveLength(1);
    expect(t.adapter.last.sent.at(-1)).toBe('Review this too');
    await t.engine.idle();
    expect((await t.events(id)).at(-1)).toMatchObject({
      kind: 'user',
      text: 'Review this too',
      display: 'Display text',
      run: 'run_1',
    });
  });

  it('keeps the session open in a new process with the same run ID', async () => {
    const id = await open(two());
    await ask('S1');
    const task = await t.engine.sendMessage(id, 'Here is my answer');
    expect(task.status).toBe('running');
    const next = t.adapter.last;
    expect(t.adapter.runs).toHaveLength(2);
    expect(next.options.resumeSessionId).toBe('S1');
    expect(next.runId).toBe('run_1');
    expect(next.sent).toEqual(['Here is my answer']);
    await finish('Done');
    expect(t.tasks.runs(id)).toMatchObject([
      { run: 'run_1', status: 'done', result: 'Done', session: 'S1' },
    ]);
  });

  it.each(['undeclared', 'error'] as const)(
    'keeps the session active in %s state',
    async (status) => {
      const id = await open(two());
      const run = t.adapter.last;
      run.session('S1');
      if (status === 'undeclared') {
        run.tryStop();
        run.tryStop();
        run.tryStop();
      } else {
        run.turnFailed('API error');
      }
      await t.engine.idle();
      expect(t.task(id)).toMatchObject({ status: 'stopped', reason: status });
      await t.engine.sendMessage(id, 'Try again');
      expect(t.adapter.last.runId).toBe('run_1');
      expect(t.adapter.last.options.resumeSessionId).toBe('S1');
      expect(t.task(id).reason).toBeUndefined();
      expect(t.task(id).message).toBeUndefined();
    },
  );

  it('keeps initial settings for session continuation and manual restarts, uses latest settings only for reexecution', async () => {
    const id = await open(
      workflow([agentNode('n1', { model: 'sonnet', permission: 'plan' })]),
    );
    await ask();
    t.workflows.put(
      'w',
      workflow([agentNode('n1', { model: 'opus', permission: 'auto' })]),
    );
    await t.engine.sendMessage(id, 'Answer');
    const frozen = {
      model: 'sonnet',
      permissionMode: 'plan',
      resumeSessionId: 'S1',
    };
    expect(t.adapter.last.options).toMatchObject(frozen);
    await t.engine.interrupt(id);
    await t.engine.resume(id);
    expect(t.adapter.last.options).toMatchObject(frozen);
    await t.engine.interrupt(id);
    await t.engine.rerun(id);
    expect(t.adapter.last.options).toMatchObject({
      model: 'opus',
      permissionMode: 'auto',
    });
    expect(t.adapter.last.options.resumeSessionId).toBeUndefined();
    expect(t.tasks.runs(id)[0]).toMatchObject({
      model: 'sonnet',
      permission: 'plan',
    });
  });

  it('does not replace with a new session if no ongoing session exists', async () => {
    const id = await open(two());
    await t.engine.declareAsk(t.adapter.last.runId);
    t.adapter.last.tryStop();
    await t.engine.idle();
    await expect(t.engine.sendMessage(id, 'Answer')).rejects.toMatchObject({
      code: 'CONFLICT',
    });
    expect(t.adapter.runs).toHaveLength(1);
  });

  it('waits and sends when no slot is available', async () => {
    const id = await open(two(), { config: { maxConcurrentAgents: 1 } });
    await ask();
    await t.engine.createTask('w', { trigger: 'manual', input: 'other' });
    await t.engine.idle();
    const task = await t.engine.sendMessage(id, 'Answer');
    expect(task.status).toBe('queued');
    await finish();
    expect(t.task(id).status).toBe('running');
    expect(t.adapter.last.sent).toEqual(['Answer']);
  });

  it('continues conversation in a new run of the same node after completion and pause', async () => {
    const id = await open(
      workflow([agentNode('n1', { pauseAfter: true }), agentNode('n2')]),
    );
    t.adapter.last.session('S1');
    await finish('Initial result');
    expect(t.task(id)).toMatchObject({
      status: 'action-required',
      reason: 'review',
    });

    await t.engine.sendMessage(id, 'Refine this');
    const next = t.adapter.last;
    expect(next.runId).toBe('run_2');
    expect(next.options.resumeSessionId).toBe('S1');
    expect(next.sent).toEqual(['Refine this']);
    expect(t.task(id).current).toMatchObject({ run: 'run_2', node: 'n1' });

    await finish('Updated result');
    expect(t.task(id)).toMatchObject({
      status: 'action-required',
      reason: 'review',
    });
    expect(t.tasks.runs(id).map((run) => [run.run, run.result])).toEqual([
      ['run_1', 'Initial result'],
      ['run_2', 'Updated result'],
    ]);
    expect(t.engine.getTask(id).results['n1']!.result).toBe('Updated result');
  });

  it('returns CONFLICT if not an agent node or unable to send', async () => {
    const id = await open(workflow([pluginNode('s1', 'nope/send')]));
    await expect(t.engine.sendMessage(id, 'x')).rejects.toMatchObject({
      code: 'CONFLICT',
    });
    await expect(t.engine.sendMessage('nope', 'x')).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });
    t.workflows.put('a', workflow([agentNode('n1')]));
    const done = await t.engine.createTask('a', {
      trigger: 'manual',
      input: 'y',
    });
    await t.engine.idle();
    await finish();
    expect(t.task(done.id)).toMatchObject({
      status: 'finished',
      reason: 'done',
    });
    await expect(t.engine.sendMessage(done.id, 'x')).rejects.toMatchObject({
      code: 'CONFLICT',
    });
  });

  it('returns CONFLICT while waiting for a slot', async () => {
    await open(two(), { config: { maxConcurrentAgents: 1 } });
    const queued = await t.engine.createTask('w', {
      trigger: 'manual',
      input: 'y',
    });
    await t.engine.idle();
    await expect(t.engine.sendMessage(queued.id, 'x')).rejects.toMatchObject({
      code: 'CONFLICT',
    });
  });
});

describe('proceed', () => {
  it('proceeds to the next node after completion and pause', async () => {
    const id = await open(
      workflow([agentNode('n1', { pauseAfter: true }), agentNode('n2')]),
    );
    await finish();
    const task = await t.engine.proceed(id);
    expect(task.current).toMatchObject({ node: 'n2' });
    expect(task.status).toBe('running');
    const events = await t.events(id);
    expect(events.find((event) => event.kind === 'human')).toMatchObject({
      action: 'proceed',
      run: 'run_1',
    });
  });

  it('returns conflict if not paused state', async () => {
    const id = await open(two());
    await expect(t.engine.proceed(id)).rejects.toMatchObject({
      code: 'CONFLICT',
    });
  });
});

describe('rerun', () => {
  it('returns failure if execution errored', async () => {
    // If a node is not present in the loaded plugin, the node fails with an error.
    const id = await open(workflow([pluginNode('s1', 'nope/send')]));
    expect(t.task(id)).toMatchObject({ status: 'stopped', reason: 'error' });
    await t.engine.rerun(id);
    await t.engine.idle();
    expect(t.tasks.runs(id)).toMatchObject([
      { run: 'run_1', node: 's1', status: 'failed' },
    ]);
    const ends = (await t.events(id)).filter(
      (event) => event.kind === 'node-end',
    );
    expect(ends).toMatchObject([{ status: 'failed' }]);
  });

  it('keeps as cancelled and restarts with new execution on same node', async () => {
    const id = await open(two());
    await ask('S1');
    await t.engine.rerun(id);
    expect(t.tasks.runs(id)).toMatchObject([
      { run: 'run_1', node: 'n1', status: 'cancelled', session: 'S1' },
    ]);
    expect(t.task(id).current).toMatchObject({ run: 'run_2', node: 'n1' });
    // A new session node starts with a new session.
    expect(t.adapter.last.options.resumeSessionId).toBeUndefined();
    expect(t.adapter.last.sent[0]).toContain('n1 instruction');
    expect(kinds(await t.events(id))).toContain('human');
  });

  it('sends prompt again to target session in continue node', async () => {
    const id = await open(
      workflow([
        agentNode('n1'),
        agentNode('n2', { session: { mode: 'continue', from: 'n1' } }),
      ]),
    );
    t.adapter.last.session('A');
    await finish();
    await ask('A');
    await t.engine.rerun(id);
    expect(t.adapter.last.options.resumeSessionId).toBe('A');
    expect(t.adapter.last.sent[0]).toContain('n2 instruction');
  });

  it('keeps previous record unchanged when resuming paused node', async () => {
    const id = await open(
      workflow([agentNode('n1', { pauseAfter: true }), agentNode('n2')]),
    );
    await finish('Initial');
    await t.engine.rerun(id);
    expect(t.tasks.runs(id)).toMatchObject([{ run: 'run_1', status: 'done' }]);
    expect(t.task(id).current).toMatchObject({ run: 'run_2', node: 'n1' });
  });

  it('can retry execution on condition node with error', async () => {
    const id = await open(
      workflow([conditionNode('c1', 'input.pr', 'x'), agentNode('n2')], {
        edges: [{ from: 'c1', when: true, to: 'n2' }],
      }),
    );
    expect(t.task(id)).toMatchObject({ status: 'stopped', reason: 'error' });
    t.workflows.edit('w', (definition) => {
      definition.nodes[0] = conditionNode('c1', 'input', 'x');
    });
    await t.engine.rerun(id);
    expect(t.task(id).current!.node).toBe('n2');
  });

  it('returns conflict if in progress', async () => {
    const id = await open(two());
    await expect(t.engine.rerun(id)).rejects.toMatchObject({
      code: 'CONFLICT',
    });
  });
});

describe('interrupt', () => {
  it('keeps as terminated after stopping and closing in progress process', async () => {
    const id = await open(two());
    const run = t.adapter.last;
    const task = await t.engine.interrupt(id);
    expect(task).toMatchObject({
      status: 'stopped',
      reason: 'interrupted',
      message: ko.reason.interruptedByUser(),
    });
    expect(run.interrupts).toBe(1);
    expect(run.closed).toBe(true);
    expect(t.osNotices).toEqual([]);
    // Declarations from closed processes are not received.
    await expect(t.engine.declareDone(run.runId, 'x')).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });
  });

  it.each(['failed', 'done'] as const)(
    'keeps original execution unchanged despite %s events from previous process on resume request',
    async (kind) => {
      const id = await open(two());
      const old = t.adapter.last;
      old.session('S');
      await t.engine.idle();
      if (kind === 'done') await t.engine.declareDone(old.runId, 'Old result');
      const interrupt = t.engine.interrupt(id);
      const resume = t.engine.resume(id);
      if (kind === 'failed') old.turnFailed('Previous process');
      else old.turnEnd();
      await Promise.all([interrupt, resume]);
      await t.engine.idle();
      expect(t.task(id)).toMatchObject({
        status: 'running',
        current: { node: 'n1', session: 'S', run: old.runId },
      });
      expect(t.adapter.runs).toHaveLength(2);
      await finish('Resumed result');
      expect(t.task(id).current?.node).toBe('n2');
      expect(t.tasks.runs(id).map((run) => run.result)).toEqual([
        'Resumed result',
      ]);
    },
  );

  it('discards turn end sent by adapter on pause', async () => {
    const id = await open(two(), {
      adapters: [new FakeAdapter({ supports: { stopHook: false } })],
    });
    const run = t.adapter.last;
    run.interrupt = () => {
      run.interrupts += 1;
      run.turnEnd();
    };
    await t.engine.interrupt(id);
    await t.engine.idle();
    expect(run.interrupts).toBe(1);
    expect(run.sent).toHaveLength(1);
    expect(t.task(id)).toMatchObject({
      status: 'stopped',
      reason: 'interrupted',
    });
    expect(kinds(await t.events(id))).not.toContain('turn-end');
  });

  it('returns approval as rejected', async () => {
    const id = await open(two());
    const { answer } = t.adapter.last.requestApproval('a1', 'Bash');
    await t.engine.idle();
    const task = await t.engine.interrupt(id);
    await expect(answer).resolves.toBe(false);
    expect(task.current!.approval).toBeUndefined();
  });

  it('removes a task waiting for an agent slot from the queue', async () => {
    const first = await open(two(), { config: { maxConcurrentAgents: 1 } });
    const queued = await t.engine.createTask('w', {
      trigger: 'manual',
      input: 'y',
    });
    await t.engine.idle();
    await t.engine.interrupt(queued.id);
    await finish();
    expect(t.task(first).current!.node).toBe('n2');
    expect(t.task(queued.id)).toMatchObject({
      status: 'stopped',
      reason: 'interrupted',
    });
    expect(t.adapter.runs).toHaveLength(2);
  });

  it('stops running plugin node and discards result', async () => {
    const pending = deferred<never>();
    let ctx: PluginContext | undefined;
    const id = await open(workflow([pluginNode('s1', 'test/slow')]), {
      plugins: [
        testPlugin({
          nodes: {
            slow: {
              execute: (_args, received) => {
                ctx = received;
                return pending.promise;
              },
            },
          },
        }),
      ],
    });
    await t.engine.interrupt(id);
    await t.engine.idle();
    expect(ctx?.signal.aborted).toBe(true);
    expect(t.task(id)).toMatchObject({
      status: 'stopped',
      reason: 'interrupted',
    });
  });

  it('returns CONFLICT for a stopped task', async () => {
    const id = await open(two());
    await ask();
    await expect(t.engine.interrupt(id)).rejects.toMatchObject({
      code: 'CONFLICT',
    });
  });
});

describe('resume', () => {
  it('resumes agent node session with same execution ID and continues', async () => {
    const id = await open(two());
    t.adapter.last.session('S1');
    await t.engine.idle();
    await t.engine.interrupt(id);
    await t.engine.resume(id);
    const next = t.adapter.last;
    expect(next.runId).toBe('run_1');
    expect(next.options.resumeSessionId).toBe('S1');
    expect(next.sent).toEqual([ko.resume()]);
    await t.engine.idle();
    expect((await t.events(id)).at(-1)).toMatchObject({
      kind: 'prompt',
      text: ko.resume(),
    });
  });

  it('restarts the run when there is no session to resume', async () => {
    const id = await open(two());
    await t.engine.interrupt(id);
    await t.engine.resume(id);
    expect(t.task(id).current).toMatchObject({ run: 'run_2', node: 'n1' });
    expect(t.tasks.runs(id)).toMatchObject([
      { run: 'run_1', status: 'cancelled' },
    ]);
    expect(t.adapter.last.sent[0]).toContain('n1 instruction');
  });

  it('returns CONFLICT unless the task was interrupted', async () => {
    const id = await open(two());
    await expect(t.engine.resume(id)).rejects.toMatchObject({
      code: 'CONFLICT',
    });
  });
});

describe('close', () => {
  it('stops running and marks execution as cancelled then ends', async () => {
    const id = await open(two());
    const run = t.adapter.last;
    run.session('S1');
    await t.engine.idle();
    const task = await t.engine.close(id);
    expect(task).toMatchObject({ status: 'finished', reason: 'closed' });
    expect(run.closed).toBe(true);
    expect(t.tasks.runs(id)).toMatchObject([
      { run: 'run_1', status: 'cancelled', session: 'S1' },
    ]);
    await expect(t.engine.close(id)).rejects.toMatchObject({
      code: 'CONFLICT',
    });
    await expect(t.engine.rerun(id)).rejects.toMatchObject({
      code: 'CONFLICT',
    });
  });

  it('rejects attempts to finish an already finished task', async () => {
    const id = await open(workflow([agentNode('n1')]));
    await finish();
    await expect(t.engine.close(id)).rejects.toMatchObject({
      code: 'CONFLICT',
    });
  });
});

describe('waits for external response', () => {
  /**
   * Creates external response waiting for plugin nodes (e.g., execute + poll). Confirmation is skipped due to
   * long intervals during testing.
   */
  async function waiting(): Promise<string> {
    const id = await open(
      workflow([pluginNode('s1', 'test/wait'), agentNode('n2')]),
      {
        plugins: [
          testPlugin({
            nodes: {
              wait: {
                execute: () => ({ asked: true }),
                poll: () => ({ done: false }),
                pollIntervalSeconds: 3600,
              },
            },
          }),
        ],
      },
    );
    expect(t.task(id).status).toBe('waiting');
    return id;
  }

  it('keeps polling state after stopping and stops without notifying', async () => {
    const id = await waiting();
    const notices = t.osNotices.length;
    const task = await t.engine.interrupt(id);
    expect(task).toMatchObject({
      status: 'stopped',
      reason: 'interrupted',
      message: ko.reason.interruptedByUser(),
      current: { use: 'test/wait', state: { asked: true } },
    });
    await t.engine.idle();
    expect(t.osNotices).toHaveLength(notices);
  });

  it('returns to external response waiting without execute after resuming', async () => {
    const id = await waiting();
    const run = t.task(id).current!.run;
    await t.engine.interrupt(id);
    const task = await t.engine.resume(id);
    await t.engine.idle();

    expect(task).toMatchObject({ status: 'waiting', current: { run } });
    expect(t.task(id)).not.toHaveProperty('message');
    // The `execute` was not called again.
    expect(
      kinds(await t.events(id)).filter((kind) => kind === 'plugin-start'),
    ).toHaveLength(1);
  });

  it('keeps conflict for progress, retry, restart, and message while allowing task end', async () => {
    const id = await waiting();
    for (const attempt of [
      () => t.engine.proceed(id),
      () => t.engine.rerun(id),
      () => t.engine.resume(id),
      () => t.engine.sendMessage(id, 'x'),
    ]) {
      await expect(attempt()).rejects.toMatchObject({ code: 'CONFLICT' });
    }
    expect(await t.engine.close(id)).toMatchObject({
      status: 'finished',
      reason: 'closed',
    });
  });
});
