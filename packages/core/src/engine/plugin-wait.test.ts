/**
 * Tests plugin nodes that wait for an external response (execute + poll) and
 * plugin storage (ctx.store) through the workflow engine. Polling uses
 * setTimeout, so the tests replace it with a fake clock. Files are really
 * written, and idle() waits for them.
 */
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type {
  PluginContext,
  PluginNodeDef,
  PluginPollResult,
} from '../plugins/types.js';
import { prompts } from '../prompts/index.js';
import type { TaskRecord } from '../records.js';
import { testPlugin, type FakePlugin } from '../test-support/fakes.js';
import {
  createTestEngine,
  deferred,
  kinds,
  type TestEngine,
} from '../test-support/test-engine.js';
import { agentNode, pluginNode, workflow } from '../test-support/workflows.js';
import type { JsonValue } from '../json.js';
import type { WorkflowDefinition } from '../workflow/types.js';

const ko = prompts('ko');
let t: TestEngine;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
});

afterEach(async () => {
  await t.cleanup();
  vi.useRealTimers();
});

type Execute = PluginNodeDef['execute'];
type Poll = NonNullable<PluginNodeDef['poll']>;

const ANSWER = {
  type: 'object',
  properties: { answer: { type: 'string' } },
  required: ['answer'],
};

/**
 * Adds a node `wait` that waits for a response from the test plugin `test`. Sets the plugin profile type to
 * `bot`.
 */
function waitPlugin(patch: Partial<PluginNodeDef> = {}): FakePlugin {
  return testPlugin({
    nodes: {
      wait: {
        name: 'Wait',
        profile: 'bot',
        input: { type: 'object', properties: { text: { type: 'string' } } },
        output: ANSWER,
        execute: ({ input }) => ({ asked: input['text'] ?? '' }),
        poll: () => ({ done: false }),
        ...patch,
      },
    },
  });
}

const waitNode = () =>
  pluginNode('w1', 'test/wait', {
    name: 'Wait for an answer',
    profile: 'profile_1',
    inputs: { text: { value: 'Deploy now?' } },
  });

async function open(
  plugin: FakePlugin,
  definition: WorkflowDefinition = workflow([waitNode(), agentNode('n2')]),
): Promise<TestEngine> {
  t = await createTestEngine({
    workflows: { w: definition },
    plugins: [plugin],
  });
  const profile = await t.engine.createProfile({
    plugin: 'test',
    type: 'bot',
    name: 'Bot',
    values: { token: 'tok-1' },
  });
  expect(profile.id).toBe('profile_1');
  return t;
}

async function trigger(): Promise<string> {
  const task = await t.engine.createTask('w', {
    trigger: 'manual',
    input: 'x',
  });
  await t.engine.idle();
  return task.id;
}

/** Advances the fake clock by `ms`, then waits for the started processing to complete. */
async function advance(ms: number): Promise<void> {
  await vi.advanceTimersByTimeAsync(ms);
  await t.engine.idle();
}

describe('waits for response in plugin node', () => {
  it('stores the polling state returned by execute along with node and plugin profile ID for external response waiting and proceeds to one step, leaving a plugin-wait', async () => {
    const poll = vi.fn<Poll>(() => ({ done: false }));
    await open(waitPlugin({ poll }));
    const save = vi.spyOn(t.tasks, 'save');
    const id = await trigger();

    const task = t.task(id);
    expect(task).toMatchObject({
      status: 'waiting',
      current: {
        node: 'w1',
        type: 'plugin',
        use: 'test/wait',
        profile: 'profile_1',
        state: { asked: 'Deploy now?' },
      },
    });
    // Tasks waiting for external responses have neither a reason nor a message.
    expect(task).not.toHaveProperty('reason');
    expect(task).not.toHaveProperty('message');
    // Storing polling state includes external response waiting from the start. It does not store only polling
    // state first.
    const saved = save.mock.calls.map(([record]) => structuredClone(record));
    const withState = saved.filter((record) => record.current?.state);
    expect(withState.length).toBeGreaterThan(0);
    expect(withState.every((record) => record.status === 'waiting')).toBe(true);
    expect(withState[0]).toMatchObject({
      status: 'waiting',
      current: { use: 'test/wait', profile: 'profile_1' },
    });
    const events = await t.events(id);
    expect(kinds(events).slice(-4)).toEqual([
      'status',
      'plugin-start',
      'plugin-wait',
      'status',
    ]);
    expect(events.at(-2)).toMatchObject({
      kind: 'plugin-wait',
      state: { asked: 'Deploy now?' },
      intervalSeconds: 5,
      node: 'w1',
    });
    expect(events.at(-1)).toMatchObject({ kind: 'status', status: 'waiting' });
    expect(JSON.stringify(events)).not.toContain('tok-1');
    expect(poll).not.toHaveBeenCalled();
    // No confirmation is needed, so no notification is sent.
    expect(t.osNotices).toEqual([]);
  });

  it('when poll completes, checks the result against output schema and uses it as result, then proceeds to next node. Does not record on each call', async () => {
    const replies: PluginPollResult[] = [
      { done: false },
      { done: false },
      { done: true, result: { answer: 'Approve' } },
    ];
    const poll = vi.fn<Poll>(({ state }) => {
      // Even if the plugin updates the polling state, the saved polling state remains unchanged.
      (state as { asked: string }).asked = 'Changed';
      return replies.shift()!;
    });
    await open(waitPlugin({ poll }));
    const id = await trigger();
    const before = (await t.events(id)).length;

    await advance(5000);
    await advance(5000);
    expect(t.task(id).status).toBe('waiting');
    expect(await t.events(id)).toHaveLength(before);
    await advance(5000);

    expect(poll).toHaveBeenCalledTimes(3);
    for (const [args] of poll.mock.calls) {
      expect(args).toEqual({
        state: { asked: 'Changed' },
        profile: { token: 'tok-1' },
      });
    }
    expect(t.tasks.runs(id)).toMatchObject([
      { node: 'w1', status: 'done', result: { answer: 'Approve' } },
    ]);
    expect(t.task(id)).toMatchObject({
      status: 'running',
      current: { node: 'n2' },
    });
    expect(t.adapter.runs).toHaveLength(1);
    const events = await t.events(id);
    expect(kinds(events.slice(before))).toEqual([
      'plugin-end',
      'node-end',
      'node-start',
      'status',
      'prompt',
    ]);
    expect(kinds(events).filter((kind) => kind === 'plugin-wait')).toHaveLength(
      1,
    );
  });

  it('the initial polling state passed is the value returned by execute', async () => {
    const poll = vi.fn<Poll>(() => ({ done: false }));
    await open(waitPlugin({ poll }));
    await trigger();
    await advance(5000);

    expect(poll.mock.calls[0]![0].state).toEqual({ asked: 'Deploy now?' });
  });

  it('if node has no output schema, discards the given value and does not retain result', async () => {
    await open(
      waitPlugin({
        output: undefined,
        poll: () => ({ done: true, result: { anything: 1 } }),
      }),
    );
    const id = await trigger();
    await advance(5000);

    expect(t.tasks.runs(id)).toEqual([
      expect.not.objectContaining({ result: expect.anything() }),
    ]);
    expect(t.task(id).current?.node).toBe('n2');
  });

  it('if the given value indicating completion does not match output schema, throws an error', async () => {
    await open(waitPlugin({ poll: () => ({ done: true, result: { no: 1 } }) }));
    const id = await trigger();
    await advance(5000);

    expect(t.task(id)).toMatchObject({
      status: 'stopped',
      reason: 'error',
      message: expect.stringContaining(
        ko.reason.pluginOutput('test/wait', []).trim(),
      ),
    });
    expect((await t.events(id)).find((e) => e.kind === 'plugin-end')).toEqual(
      expect.objectContaining({ ok: false }),
    );
    expect(t.adapter.runs).toEqual([]);
  });

  it.each<[string, Poll, () => string]>([
    [
      'shows the thrown message',
      () => {
        throw new Error('Telegram 401');
      },
      () => 'Telegram 401',
    ],
    [
      'reports a failure when the error has no message',
      () => Promise.reject(new Error('')),
      () => ko.reason.pluginFailed('test/wait'),
    ],
    [
      'rejects a response without done',
      () => ({ finished: true }) as unknown as PluginPollResult,
      () => ko.reason.pluginPollReply('test/wait'),
    ],
    [
      'rejects an empty response',
      () => undefined as unknown as PluginPollResult,
      () => ko.reason.pluginPollReply('test/wait'),
    ],
  ])(
    'if poll fails with %s error, stops further calls',
    async (_name, fn, reason) => {
      const poll = vi.fn<Poll>(fn);
      await open(waitPlugin({ poll }));
      const id = await trigger();
      await advance(5000);
      await advance(20_000);

      expect(t.task(id)).toMatchObject({
        status: 'stopped',
        reason: 'error',
        message: reason(),
      });
      expect(poll).toHaveBeenCalledOnce();
      expect((await t.events(id)).at(-2)).toMatchObject({
        kind: 'plugin-end',
        ok: false,
        error: reason(),
      });
      expect(t.osNotices).toEqual([expect.objectContaining({ kind: 'error' })]);
    },
  );

  it('keeps polling state as JSON when execute fails to return it', async () => {
    const poll = vi.fn<Poll>(() => ({ done: false }));
    await open(waitPlugin({ execute: () => ({ big: 1n }) as never, poll }));
    const id = await trigger();
    await advance(10_000);

    expect(t.task(id)).toMatchObject({
      status: 'stopped',
      reason: 'error',
      message: expect.stringContaining(
        ko.reason.pluginState('test/wait', []).trim(),
      ),
    });
    expect(t.task(id).current).not.toHaveProperty('state');
    expect(kinds(await t.events(id))).not.toContain('plugin-wait');
    expect(poll).not.toHaveBeenCalled();
  });

  it('returns null polling state when execute returns nothing', async () => {
    const poll = vi.fn<Poll>(() => ({ done: false }));
    await open(waitPlugin({ execute: () => undefined, poll }));
    const id = await trigger();
    await advance(5000);

    expect(t.task(id)).toMatchObject({ status: 'waiting' });
    expect(t.task(id).current?.state).toBeNull();
    expect(poll.mock.calls[0]![0].state).toBeNull();
  });

  it('counts interval from end of prior call start, including first execute, without overlap', async () => {
    const pending = deferred<PluginPollResult>();
    const replies = [() => pending.promise, () => ({ done: false as const })];
    const poll = vi.fn<Poll>(() => replies.shift()!());
    await open(waitPlugin({ pollIntervalSeconds: 3, poll }));
    await trigger();

    await advance(2999);
    expect(poll).not.toHaveBeenCalled();
    await advance(1);
    expect(poll).toHaveBeenCalledOnce();
    // No subsequent call is made until the previous call has finished.
    await advance(10_000);
    expect(poll).toHaveBeenCalledOnce();
    pending.resolve({ done: false });
    await t.engine.idle();
    await advance(2999);
    expect(poll).toHaveBeenCalledOnce();
    await advance(1);
    expect(poll).toHaveBeenCalledTimes(2);
  });

  it.each([
    ['defaults to five seconds', undefined, 5000],
    ['enforces a one-second minimum', 0.2, 1000],
  ])('sets interval to %s', async (_name, seconds, ms) => {
    const poll = vi.fn<Poll>(() => ({ done: false }));
    await open(waitPlugin({ pollIntervalSeconds: seconds, poll }));
    await trigger();

    await advance(ms - 1);
    expect(poll).not.toHaveBeenCalled();
    await advance(1);
    expect(poll).toHaveBeenCalledOnce();
    await advance(ms);
    expect(poll).toHaveBeenCalledTimes(2);
  });

  it('on each load, re-finds node by saved use and re-reads plugin profile', async () => {
    const first = vi.fn<Poll>(() => ({ done: false }));
    const second = vi.fn<Poll>(() => ({ done: false }));
    await open(waitPlugin({ poll: first }));
    const id = await trigger();
    await advance(5000);
    expect(first).toHaveBeenCalledOnce();

    t.plugins.replace([waitPlugin({ poll: second, pollIntervalSeconds: 2 })]);
    await t.engine.reloadPlugins();
    await t.engine.updateProfile('profile_1', { values: { token: 'tok-2' } });
    // The next interval (5 seconds) is defined at the time the previous call ends.
    await advance(5000);
    expect(first).toHaveBeenCalledOnce();
    expect(second).toHaveBeenCalledOnce();
    expect(second.mock.calls[0]![0]).toEqual({
      state: { asked: 'Deploy now?' },
      profile: { token: 'tok-2' },
    });
    // After that, the interval of the new definition is used.
    await advance(2000);
    expect(second).toHaveBeenCalledTimes(2);
    expect(t.task(id).status).toBe('waiting');
  });

  it.each([
    [
      'missing node',
      () => testPlugin(),
      () => ko.reason.pluginNodeMissing('test/wait'),
    ],
    [
      'missing poll',
      () => waitPlugin({ poll: undefined }),
      () => ko.reason.pluginPollMissing('test/wait'),
    ],
  ])(
    'after re-reading plugin settings, fails at next confirmation with %s',
    async (_name, next, reason) => {
      await open(waitPlugin());
      const id = await trigger();
      t.plugins.replace([next()]);
      await t.engine.reloadPlugins();
      await advance(5000);

      expect(t.task(id)).toMatchObject({
        status: 'stopped',
        reason: 'error',
        message: reason(),
      });
    },
  );

  it('if plugin profile is deleted, fails at next confirmation with that reason', async () => {
    const poll = vi.fn<Poll>(() => ({ done: false }));
    await open(waitPlugin({ poll }));
    const id = await trigger();
    await t.engine.deleteProfile('profile_1');
    await advance(5000);

    expect(poll).not.toHaveBeenCalled();
    expect(t.task(id)).toMatchObject({
      status: 'stopped',
      reason: 'error',
      message: ko.reason.profileMissing('profile_1'),
    });
  });

  it('execute and poll receive same termination signal, and both use ctx.notify and ctx.updateTask during poll', async () => {
    const contexts: PluginContext[] = [];
    await open(
      waitPlugin({
        execute: (_args, ctx) => {
          contexts.push(ctx);
          return { asked: 'q' };
        },
        async poll(_args, ctx) {
          contexts.push(ctx);
          await ctx.notify({ title: 'No reply yet' });
          await ctx.updateTask({ title: 'Waiting for a reply' });
          return { done: false };
        },
      }),
    );
    const id = await trigger();
    await advance(5000);

    expect(contexts).toHaveLength(2);
    expect(contexts[1]!.signal).toBe(contexts[0]!.signal);
    expect(contexts[1]!.task).toEqual(contexts[0]!.task);
    expect(t.task(id)).toMatchObject({
      status: 'waiting',
      title: 'Waiting for a reply',
    });
    expect(t.osNotices).toEqual([
      expect.objectContaining({ kind: 'node', title: 'No reply yet' }),
    ]);
    expect(kinds(await t.events(id)).slice(-2)).toEqual(['notify', 'title']);
  });

  it('plugin node does not grab a concurrent execution slot while waiting', async () => {
    t = await createTestEngine({
      workflows: {
        w: workflow([pluginNode('w1', 'test/wait')]),
        a: workflow([agentNode('n1')]),
      },
      plugins: [waitPlugin({ profile: undefined })],
      config: { maxConcurrentAgents: 1 },
    });
    const waiting = await trigger();
    const agent = await t.engine.createTask('a', {
      trigger: 'manual',
      input: 'x',
    });
    await t.engine.idle();

    expect(t.task(waiting).status).toBe('waiting');
    expect(t.task(agent.id).status).toBe('running');
  });
});

describe('interrupts, resumes, re-executes, and re-enables external response waiting', () => {
  /** Node that counts execute and poll calls. Execute returns a different polling state each time it is invoked. */
  function counting(poll: Poll = () => ({ done: false })) {
    let rounds = 0;
    const execute = vi.fn<Execute>(() => ({ round: ++rounds }));
    const pollFn = vi.fn<Poll>(poll);
    return {
      execute,
      poll: pollFn,
      plugin: waitPlugin({ execute, poll: pollFn }),
    };
  }

  it('clears pending confirmation on interruption and retains polling state. Late results are discarded', async () => {
    const pending = deferred<PluginPollResult>();
    let signal: AbortSignal | undefined;
    const { poll, plugin } = counting((_args, ctx) => {
      signal = ctx.signal;
      return pending.promise;
    });
    await open(plugin);
    const id = await trigger();
    await advance(5000);
    expect(poll).toHaveBeenCalledOnce();

    const task = await t.engine.interrupt(id);
    expect(signal?.aborted).toBe(true);
    expect(task).toMatchObject({
      status: 'stopped',
      reason: 'interrupted',
      message: ko.reason.interruptedByUser(),
      current: { use: 'test/wait', profile: 'profile_1', state: { round: 1 } },
    });
    pending.resolve({ done: true, result: { answer: 'Late reply' } });
    await advance(60_000);
    expect(poll).toHaveBeenCalledOnce();
    expect(t.task(id).status).toBe('stopped');
    expect(t.tasks.runs(id)).toEqual([]);
    expect(kinds(await t.events(id))).not.toContain('plugin-end');
    // The user stopped the task, so no notification is sent.
    expect(t.osNotices).toEqual([]);
  });

  it('does not trigger additional confirmations between interruptions', async () => {
    const { poll, plugin } = counting();
    await open(plugin);
    const id = await trigger();
    await advance(5000);
    await t.engine.interrupt(id);
    await advance(60_000);

    expect(poll).toHaveBeenCalledOnce();
  });

  it('after resuming, immediately confirms with existing polling state without execute. On re-execution, starts with execute', async () => {
    const { execute, poll, plugin } = counting();
    await open(plugin);
    const id = await trigger();
    const run = t.task(id).current!.run;
    await t.engine.interrupt(id);

    const resumed = await t.engine.resume(id);
    expect(resumed).toMatchObject({ status: 'waiting', current: { run } });
    expect(resumed).not.toHaveProperty('message');
    await advance(0);
    expect(poll).toHaveBeenCalledOnce();
    expect(poll.mock.calls[0]![0].state).toEqual({ round: 1 });
    expect(execute).toHaveBeenCalledOnce();
    expect(kinds(await t.events(id)).slice(-3)).toEqual([
      'status',
      'human',
      'status',
    ]);
    await advance(5000);
    expect(poll).toHaveBeenCalledTimes(2);

    await t.engine.interrupt(id);
    await t.engine.rerun(id);
    await t.engine.idle();
    expect(execute).toHaveBeenCalledTimes(2);
    const task = t.task(id);
    expect(task.current?.run).not.toBe(run);
    expect(task).toMatchObject({
      status: 'waiting',
      current: { state: { round: 2 } },
    });
    expect(t.tasks.runs(id)).toMatchObject([{ run, status: 'cancelled' }]);
    await advance(5000);
    expect(poll.mock.calls.at(-1)![0].state).toEqual({ round: 2 });
  });

  it('stops further confirmations after task completion', async () => {
    const { poll, plugin } = counting();
    await open(plugin);
    const id = await trigger();
    await t.engine.close(id);
    await advance(60_000);

    expect(poll).not.toHaveBeenCalled();
    expect(t.task(id)).toMatchObject({ status: 'finished', reason: 'closed' });
  });

  it('upon relaunching, starts confirmation from saved polling state without execute when resume is pressed', async () => {
    const { execute, poll, plugin } = counting();
    await open(plugin);
    const id = await trigger();
    await advance(5000);
    expect(poll).toHaveBeenCalledOnce();
    const events = (await t.events(id)).length;

    t = await t.restart();
    await advance(60000);
    expect(poll).toHaveBeenCalledOnce();
    expect(t.task(id)).toMatchObject({
      status: 'stopped',
      reason: 'interrupted',
      current: { state: { round: 1 } },
    });
    poll.mockImplementation(() => ({
      done: true,
      result: { answer: 'Approve' },
    }));
    await t.engine.resume(id);
    await advance(0);

    expect(execute).toHaveBeenCalledOnce();
    expect(poll).toHaveBeenCalledTimes(2);
    expect(poll.mock.calls[1]![0]).toEqual({
      state: { round: 1 },
      profile: { token: 'tok-1' },
    });
    expect(t.tasks.runs(id)).toMatchObject([
      { node: 'w1', status: 'done', result: { answer: 'Approve' } },
    ]);
    const after = await t.events(id);
    expect(kinds(after.slice(events))).toEqual([
      'status',
      'human',
      'status',
      'plugin-end',
      'node-end',
      'node-start',
      'status',
      'prompt',
    ]);
    expect(t.osNotices).toEqual([]);
  });

  it('keeps execution paused on exit and restarts from execute', async () => {
    const hang = deferred<JsonValue>();
    let calls = 0;
    const execute = vi.fn<Execute>(() =>
      ++calls === 1 ? hang.promise : { round: calls },
    );
    const poll = vi.fn<Poll>(() => ({ done: false }));
    await open(waitPlugin({ execute, poll }));
    const id = await trigger();
    expect(t.task(id).status).toBe('running');

    t = await t.restart();
    expect(t.task(id)).toMatchObject({
      status: 'stopped',
      reason: 'interrupted',
      message: ko.reason.interruptedByExit(),
    });
    expect(t.task(id).current).not.toHaveProperty('state');
    await t.engine.resume(id);
    await t.engine.idle();

    expect(execute).toHaveBeenCalledTimes(2);
    expect(t.task(id)).toMatchObject({
      status: 'waiting',
      current: { state: { round: 2 } },
    });
    expect(t.tasks.runs(id).map((run) => run.status)).toEqual(['cancelled']);
  });

  it('keeps polling state disabled on external response waiting', async () => {
    const { plugin } = counting();
    await open(plugin);
    const id = await trigger();
    await t.engine.idle();
    // Creates the state immediately in the store since it does not exist.
    const record: TaskRecord = t.task(id);
    delete record.current!.state;
    await t.tasks.save(record);
    await t.engine.idle();

    t = await t.restart();
    expect(t.task(id)).toMatchObject({
      status: 'stopped',
      reason: 'interrupted',
      message: ko.reason.interruptedByExit(),
    });
  });
});

describe('uses plugin store (ctx.store)', () => {
  it('saves node and data source of same plugin when workflow engine stops', async () => {
    let seen: JsonValue | undefined;
    t = await createTestEngine({
      workflows: {
        w: workflow([pluginNode('s1', 'test/mark')], {
          triggers: [
            { id: 'manual', on: 'manual' },
            { id: 'list', on: 'manual', from: { use: 'test/issues' } },
          ],
        }),
      },
      plugins: [
        testPlugin({
          nodes: {
            mark: {
              async execute(_args, ctx) {
                await ctx.store.set('last', { seen: ['PR-1'] });
              },
            },
          },
          sources: {
            issues: {
              async items(_args, ctx) {
                seen = await ctx.store.get('last');
                return [];
              },
            },
          },
        }),
      ],
    });
    await trigger();
    await t.engine.refreshList('w', 'list');
    await t.engine.idle();
    expect(seen).toEqual({ seen: ['PR-1'] });

    await t.engine.stop();
    const file = join(t.paths.plugins, 'test', 'store.json');
    expect(JSON.parse(await readFile(file, 'utf8'))).toEqual({
      version: 1,
      values: { last: { seen: ['PR-1'] } },
    });
  });

  it('waits for uncommitted values before saving when workflow engine stops', async () => {
    let store: PluginContext['store'] | undefined;
    t = await createTestEngine({
      workflows: { w: workflow([pluginNode('s1', 'test/mark')]) },
      plugins: [
        testPlugin({
          nodes: {
            mark: {
              execute(_args, ctx) {
                store = ctx.store;
              },
            },
          },
        }),
      ],
    });
    await trigger();
    void store!.set('k', 1);
    void store!.set('k', 2);

    await t.engine.stop();
    const file = join(t.paths.plugins, 'test', 'store.json');
    expect(JSON.parse(await readFile(file, 'utf8'))).toMatchObject({
      values: { k: 2 },
    });
  });
});
