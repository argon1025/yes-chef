import { problems } from '../problems.js';
import { prompts } from '../../prompts/index.js';
import { afterEach, describe, expect, it } from 'vitest';
import type { PluginContext } from '../../plugins/types.js';
import { FakeAdapter } from '../../test-support/fake-adapter.js';
import { testPlugin } from '../../test-support/fakes.js';
import {
  createTestEngine,
  deferred,
  kinds,
  type TestEngine,
  type TestEngineOptions,
} from '../../test-support/test-engine.js';
import {
  agentNode,
  conditionNode,
  pluginNode,
  workflow,
} from '../../test-support/workflows.js';
import type { WorkflowDefinition } from '@yes-chef/workflow';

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
      t.task(id).current?.run ?? 'gone',
      'Review this too',
    );
    expect(task.status).toBe('running');
    expect(task.improvementAt).toBeTruthy();
    expect(t.adapter.runs).toHaveLength(1);
    expect(t.adapter.last.sent.at(-1)).toBe('Review this too');
    await t.engine.idle();
    expect((await t.events(id)).at(-1)).toMatchObject({
      kind: 'user',
      text: 'Review this too',
      run: 'run_1',
    });
    await finish();
    expect(t.task(id).improvementAt).toBe(task.improvementAt);
  });

  it('keeps the session open in a new process with the same run ID', async () => {
    const id = await open(two());
    await ask('S1');
    const task = await t.engine.sendMessage(
      id,
      t.task(id).current?.run ?? 'gone',
      'Here is my answer',
    );
    expect(task.status).toBe('running');
    const next = t.adapter.last;
    expect(t.adapter.runs).toHaveLength(2);
    expect(task.improvementAt).toBeNull();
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
      await t.engine.sendMessage(
        id,
        t.task(id).current?.run ?? 'gone',
        'Try again',
      );
      expect(t.adapter.last.runId).toBe('run_1');
      expect(t.adapter.last.options.resumeSessionId).toBe('S1');
      expect(t.task(id).reason).toBeUndefined();
      expect(t.task(id).error).toBeUndefined();
    },
  );

  it('keeps initial settings for session continuation and manual restarts and reruns', async () => {
    const id = await open(
      workflow([agentNode('n1', { model: 'sonnet', permission: 'plan' })]),
    );
    await ask();
    t.workflows.put(
      'w',
      workflow([agentNode('n1', { model: 'opus', permission: 'auto' })]),
    );
    await t.engine.sendMessage(id, t.task(id).current?.run ?? 'gone', 'Answer');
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
      model: 'sonnet',
      permissionMode: 'plan',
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
    await expect(
      t.engine.sendMessage(id, t.task(id).current?.run ?? 'gone', 'Answer'),
    ).rejects.toMatchObject({
      code: 'CONFLICT',
    });
    expect(t.adapter.runs).toHaveLength(1);
  });

  it('waits and sends when no slot is available', async () => {
    const id = await open(two(), { config: { maxConcurrentAgents: 1 } });
    await ask();
    await t.engine.createTask('w', { trigger: 'manual', input: 'other' });
    await t.engine.idle();
    const task = await t.engine.sendMessage(
      id,
      t.task(id).current?.run ?? 'gone',
      'Answer',
    );
    expect(task.status).toBe('queued');
    await finish();
    expect(t.task(id).status).toBe('running');
    expect(t.adapter.last.sent).toEqual(['Answer']);
  });

  it('does not turn a completed result into an implicit revision during recovery', async () => {
    const id = await open(two());
    const run = t.adapter.last;
    run.session('S1');
    await t.engine.declareDone(run.runId, 'Complete');
    t = await t.restart();
    expect(t.task(id).reason).toBe('review');
    await expect(
      t.engine.sendMessage(id, run.runId, 'Refine this'),
    ).rejects.toMatchObject({ code: 'CONFLICT' });
    expect(t.adapter.runs).toHaveLength(0);
    expect(t.tasks.runs(id)).toMatchObject([{ result: 'Complete' }]);
  });

  it('returns CONFLICT if not an agent node or unable to send', async () => {
    const id = await open(workflow([pluginNode('s1', 'nope/send')]));
    await expect(
      t.engine.sendMessage(id, t.task(id).current?.run ?? 'gone', 'x'),
    ).rejects.toMatchObject({
      code: 'CONFLICT',
    });
    await expect(
      t.engine.sendMessage('nope', 'gone', 'x'),
    ).rejects.toMatchObject({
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
    await expect(
      t.engine.sendMessage(
        done.id,
        t.task(done.id).current?.run ?? 'gone',
        'x',
      ),
    ).rejects.toMatchObject({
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
    await expect(
      t.engine.sendMessage(
        queued.id,
        t.task(queued.id).current?.run ?? 'gone',
        'x',
      ),
    ).rejects.toMatchObject({
      code: 'CONFLICT',
    });
  });
});

describe('proceed', () => {
  it('proceeds to the next node after recovering a declaration', async () => {
    const id = await open(two());
    await t.engine.declareDone(t.adapter.last.runId, 'First');
    t = await t.restart();
    await expect(t.engine.proceed(id, 'stale')).rejects.toMatchObject({
      code: 'CONFLICT',
    });
    const task = await t.engine.proceed(id, t.task(id).current?.run ?? 'gone');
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
    await expect(
      t.engine.proceed(id, t.task(id).current?.run ?? 'gone'),
    ).rejects.toMatchObject({
      code: 'CONFLICT',
    });
  });
});

describe('rerun', () => {
  it('returns failure if execution errored', async () => {
    // If a node is not present in the loaded plugin, the node fails with an error.
    const id = await open(workflow([pluginNode('s1', 'nope/send')]));
    expect(t.task(id)).toMatchObject({ status: 'stopped', reason: 'error' });
    expect(t.task(id).improvementAt).toBeTruthy();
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
    expect(t.task(id).improvementAt).toBeNull();
    await t.engine.rerun(id);
    expect(t.task(id).improvementAt).toBeTruthy();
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

  it('keeps the previous record unchanged when rerunning a recovered node', async () => {
    const id = await open(two());
    await t.engine.declareDone(t.adapter.last.runId, 'Initial');
    t = await t.restart();
    await t.engine.rerun(id);
    expect(t.tasks.runs(id)).toMatchObject([{ run: 'run_1', status: 'done' }]);
    expect(t.task(id).current).toMatchObject({ run: 'run_2', node: 'n1' });
  });

  it('retries a failed branch against the original plan', async () => {
    const id = await open(
      workflow([conditionNode('c1', 'input.pr', 'x'), agentNode('n2')], {
        edges: [{ from: 'c1', when: 'match', to: 'n2' }],
      }),
    );
    expect(t.task(id)).toMatchObject({ status: 'stopped', reason: 'error' });
    t.workflows.edit('w', (definition) => {
      definition.nodes[0] = conditionNode('c1', 'input', 'x');
    });
    await t.engine.rerun(id);
    expect(t.task(id)).toMatchObject({
      status: 'stopped',
      reason: 'error',
      current: { node: 'c1' },
    });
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
      error: problems.interruptedByUser(),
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
    await t.engine.interrupt(queued.id, '  ');
    expect(t.task(queued.id).statusMemo).toBeUndefined();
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
    expect(next.sent).toEqual([prompts.resume]);
    await t.engine.idle();
    expect((await t.events(id)).at(-1)).toMatchObject({
      kind: 'prompt',
      text: prompts.resume,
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
    expect(t.task(id)).toMatchObject({
      status: 'running',
      current: { state: { asked: true } },
    });
    return id;
  }

  it('keeps polling state after stopping and stops without notifying', async () => {
    const id = await waiting();
    const notices = t.osNotices.length;
    const task = await t.engine.interrupt(id);
    expect(task).toMatchObject({
      status: 'stopped',
      reason: 'interrupted',
      error: problems.interruptedByUser(),
      current: { use: 'test/wait', state: { asked: true } },
    });
    await t.engine.idle();
    expect(t.osNotices).toHaveLength(notices);
  });

  it('resumes polling without sending another request', async () => {
    const id = await waiting();
    const run = t.task(id).current!.run;
    await t.engine.interrupt(id);
    const task = await t.engine.resume(id);
    await t.engine.idle();

    expect(task).toMatchObject({
      status: 'running',
      current: { run, state: { asked: true } },
    });
    expect(t.task(id)).not.toHaveProperty('error');
    // The `execute` was not called again.
    expect(
      kinds(await t.events(id)).filter((kind) => kind === 'plugin-start'),
    ).toHaveLength(1);
  });

  it('keeps conflict for progress, retry, restart, and message while allowing task end', async () => {
    const id = await waiting();
    for (const attempt of [
      () => t.engine.proceed(id, t.task(id).current?.run ?? 'gone'),
      () => t.engine.rerun(id),
      () => t.engine.resume(id),
      () => t.engine.sendMessage(id, t.task(id).current?.run ?? 'gone', 'x'),
    ]) {
      await expect(attempt()).rejects.toMatchObject({ code: 'CONFLICT' });
    }
    expect(await t.engine.close(id)).toMatchObject({
      status: 'finished',
      reason: 'closed',
    });
  });
});

describe('user input and branching', () => {
  const review = () =>
    workflow(
      [
        {
          id: 'answer',
          name: 'Review',
          type: 'compose',
          question: { template: 'Approve {{input}}?' },
          output: { type: 'string', enum: ['1', 'other'] },
        },
        {
          id: 'route',
          name: 'Route',
          type: 'switch',
          left: 'answer',
          cases: [
            { id: 'number', value: 1 },
            { id: 'text', value: '1' },
          ],
        },
        {
          id: 'ok',
          name: 'Approved',
          type: 'end',
          outcome: 'done',
          memo: { template: 'Approved {{input}}' },
        },
        {
          id: 'reject',
          name: 'Rejected',
          type: 'end',
          outcome: 'failed',
          memo: { template: 'Rejected {{answer}}' },
        },
      ],
      {
        edges: [
          { from: 'answer', to: 'route' },
          { from: 'route', to: 'reject', when: 'number' },
          { from: 'route', to: 'ok', when: 'text' },
          { from: 'route', to: 'reject', when: 'default' },
        ],
      },
    );

  it('restores a pending choice and accepts one answer without starting an agent', async () => {
    const id = await open(review());
    expect(t.osNotices).toMatchObject([{ kind: 'question', taskId: id }]);
    expect(t.adapter.runs).toHaveLength(0);
    t = await t.restart();
    expect(t.task(id)).toMatchObject({
      status: 'action-required',
      reason: 'question',
      current: {
        run: 'run_1',
        composition: {
          question: 'Approve x?',
          schema: { type: 'string', enum: ['1', 'other'] },
        },
      },
    });
    await expect(
      t.engine.submitComposition(id, 'run_1', { value: 'unknown' }),
    ).rejects.toMatchObject({ code: 'INVALID' });
    const first = t.engine.submitComposition(id, 'run_1', { value: '1' });
    const second = t.engine.submitComposition(id, 'run_1', { value: 'other' });
    await expect(first).resolves.toMatchObject({
      status: 'finished',
      reason: 'done',
      statusMemo: 'Approved x',
    });
    await expect(second).rejects.toMatchObject({ code: 'CONFLICT' });
    expect(t.tasks.runs(id)).toMatchObject([
      { node: 'answer', status: 'done', result: '1' },
      { node: 'route', status: 'done' },
      { node: 'ok', status: 'done' },
    ]);
    expect(await t.events(id)).toContainEqual(
      expect.objectContaining({ kind: 'switch', left: '1', branch: 'text' }),
    );
  });

  it('uses the fallback and distinguishes a failed task from a failed run', async () => {
    const id = await open(review());
    await t.engine.submitComposition(id, 'run_1', { value: 'other' });
    expect(t.task(id)).toMatchObject({
      status: 'finished',
      reason: 'failed',
      statusMemo: 'Rejected other',
    });
    expect(t.task(id).error).toBeUndefined();
    expect(t.tasks.runs(id).at(-1)).toMatchObject({
      node: 'reject',
      status: 'done',
    });
    await expect(t.engine.rerun(id)).rejects.toMatchObject({
      code: 'CONFLICT',
    });
    expect(await t.events(id)).toContainEqual(
      expect.objectContaining({
        kind: 'status',
        reason: 'failed',
        statusMemo: 'Rejected other',
      }),
    );
  });

  it('stops on unresolved memo references and allows a retry', async () => {
    const id = await open(
      workflow([
        {
          id: 'end',
          name: 'Finish',
          type: 'end',
          outcome: 'failed',
          memo: { template: '{{input.missing}}' },
        },
      ]),
    );
    expect(t.task(id)).toMatchObject({ status: 'stopped', reason: 'error' });
    await t.engine.rerun(id);
    expect(t.tasks.runs(id)).toMatchObject([{ node: 'end', status: 'failed' }]);
    expect(t.task(id).current?.run).toBe('run_2');
  });

  it('prefills free text, rejects blank and stale answers and keeps the exact submitted text', async () => {
    const id = await open(
      workflow([
        {
          id: 'answer',
          name: 'Notes',
          type: 'compose',
          question: 'Details?',
          output: { type: 'string', default: 'For x', pattern: '\\S' },
        },
      ]),
    );
    expect(t.task(id).current?.composition?.draft).toEqual({ value: 'For x' });
    await expect(
      t.engine.submitComposition(id, 'run_1', { value: '  ' }),
    ).rejects.toMatchObject({ code: 'INVALID' });
    await t.engine.rerun(id);
    await expect(
      t.engine.submitComposition(id, 'run_1', { value: 'late' }),
    ).rejects.toMatchObject({ code: 'CONFLICT' });
    await t.engine.submitComposition(id, 'run_2', { value: '  yes  ' });
    expect(t.tasks.runs(id)).toMatchObject([
      { status: 'cancelled' },
      { status: 'done', result: '  yes  ' },
    ]);
    expect(t.task(id)).toMatchObject({ status: 'finished', reason: 'done' });
    expect(t.task(id).current?.composition).toBeUndefined();
  });
});

it('keeps an interruption in history when the same session resumes and the user closes the task', async () => {
  const id = await open(two());
  t.adapter.last.session('S');
  const paused = await t.engine.interrupt(id, '  Verify first  ');
  expect(paused.statusMemo).toBe('Verify first');
  await expect(t.engine.interrupt(id, 'Overwrite')).rejects.toMatchObject({
    code: 'CONFLICT',
  });
  t = await t.restart();
  expect(t.task(id)).toMatchObject({
    status: 'stopped',
    reason: 'interrupted',
    statusMemo: 'Verify first',
  });
  await t.engine.resume(id);
  expect(t.task(id).statusMemo).toBeUndefined();
  expect(t.adapter.last.options.resumeSessionId).toBe('S');
  await t.engine.close(id, 'Superseded');
  expect(t.task(id)).toMatchObject({
    status: 'finished',
    reason: 'closed',
    statusMemo: 'Superseded',
  });
  const pauses = (await t.events(id)).filter(
    (event) => event.kind === 'status' && event.reason === 'interrupted',
  );
  expect(pauses).toMatchObject([{ run: 'run_1', statusMemo: 'Verify first' }]);
});
