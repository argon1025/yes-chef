import { problems } from './problems.js';
import { prompts } from '../prompts/index.js';
import { stat } from 'node:fs/promises';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { RUN_ID_ENV } from '../agents/node-cli.js';
import type { PluginContext, PluginSourceDef } from '../plugins/types.js';
import { sourceKey } from '../triggers/items.js';
import { FakeAdapter } from '../test-support/fake-adapter.js';
import { testPlugin } from '../test-support/fakes.js';
import {
  createTestEngine,
  deferred,
  type TestEngine,
  type TestEngineOptions,
} from '../test-support/test-engine.js';
import { agentNode, workflow } from '../test-support/workflows.js';
import { localMinute } from './local-time.js';
import type {
  ItemSource,
  ListItem,
  TriggerDefinition,
  WorkflowDefinition,
} from '@yes-chef/workflow';

let t: TestEngine;
afterEach(async () => {
  await t.cleanup();
});

const inputSchema = {
  type: 'object',
  properties: { pr: { type: 'string' } },
  required: ['pr'],
};

function withList(
  from: ItemSource,
  patch: Partial<WorkflowDefinition> = {},
  trigger: Partial<TriggerDefinition> = {},
): WorkflowDefinition {
  return workflow([agentNode('n1')], {
    name: 'PR review',
    triggers: [
      { id: 'manual', on: 'manual' },
      { id: 'prs', on: 'list', name: 'My PR', from, ...trigger },
    ],
    ...patch,
  });
}

async function open(
  from: ItemSource,
  patch: Partial<WorkflowDefinition> = {},
  options: TestEngineOptions = {},
  trigger: Partial<TriggerDefinition> = {},
): Promise<TestEngine> {
  t = await createTestEngine({
    workflows: { w: withList(from, patch, trigger) },
    ...options,
  });
  return t;
}

const items: ListItem[] = [
  { id: 'PR-1', title: 'Payment fix', data: { pr: 'https://pr/1' } },
  { id: 'PR-2', title: 'Clean logs', data: { pr: 'https://pr/2' } },
];

type Items = PluginSourceDef['items'];

/** Plugin that modifies the `items` in `test/issues`. */
function issues(fn: Items, patch: Partial<PluginSourceDef> = {}) {
  return [testPlugin({ sources: { issues: { items: fn, ...patch } } })];
}

const listStatuses = (stream: TestEngine['stream']) =>
  stream.flatMap((event) => (event.type === 'list' ? [event.list.status] : []));

describe('getList', () => {
  it('returns empty list if not previously fetched', async () => {
    await open({ use: 'test/issues' });
    expect(await t.engine.getList('w', 'prs')).toEqual({
      status: 'idle',
      items: [],
      fetchedAt: null,
      taken: [],
    });
  });

  it('returns NOT_FOUND if trigger does not have a list', async () => {
    await open({ use: 'test/issues' });
    for (const [workflow, trigger] of [
      ['w', 'manual'],
      ['w', 'nope'],
      ['nope', 'prs'],
    ] as const) {
      await expect(t.engine.getList(workflow, trigger)).rejects.toMatchObject({
        code: 'NOT_FOUND',
      });
      await expect(
        t.engine.refreshList(workflow, trigger),
      ).rejects.toMatchObject({ code: 'NOT_FOUND' });
    }
  });

  it('informs of existing task item', async () => {
    await open({ use: 'test/issues' });
    await t.deps.lists.set('w', 'prs', {
      items,
      fetchedAt: '2026-12-10T00:00:00.000Z',
    });
    await t.engine.createTask('w', { trigger: 'prs', items: ['PR-2'] });
    expect(await t.engine.getList('w', 'prs')).toMatchObject({
      items,
      fetchedAt: '2026-12-10T00:00:00.000Z',
      taken: ['PR-2'],
    });
  });
});

describe('keeps fixed list', () => {
  it('displays value of definition as item even if not fetched', async () => {
    await open({ values: ['web', { app: 'api' }] });
    expect(await t.engine.getList('w', 'prs')).toEqual({
      status: 'idle',
      items: [
        { id: 'web', title: 'web', data: 'web' },
        { id: '{"app":"api"}', title: '{"app":"api"}', data: { app: 'api' } },
      ],
      fetchedAt: null,
      taken: [],
    });
  });

  it('returns immediately saves without waiting', async () => {
    await open({ values: ['web'] });
    const state = await t.engine.refreshList('w', 'prs');
    expect(state).toMatchObject({
      status: 'idle',
      items: [{ id: 'web' }],
      fetchedAt: '2026-12-11T00:00:00.000Z',
    });
    expect(listStatuses(t.stream)).toEqual(['idle']);
  });
});

describe('runs with data source', () => {
  async function refresh() {
    const state = await t.engine.refreshList('w', 'prs');
    await t.engine.idle();
    return state;
  }

  it('starts fetch with settings and plugin profile, responds immediately, then saves and notifies', async () => {
    const pending = deferred<unknown>();
    const fn = vi.fn<Items>(() => pending.promise as Promise<never>);
    await open(
      { use: 'test/issues', profile: 'profile_1', params: { project: 'YC' } },
      {},
      {
        plugins: issues(fn, { profile: 'bot' }),
      },
    );
    await t.engine.createProfile({
      plugin: 'test',
      type: 'bot',
      name: 'Bot',
      values: { token: 's3cret-token' },
    });

    const state = await refresh();
    expect(state.status).toBe('fetching');
    expect(fn).toHaveBeenCalledOnce();
    const [args, ctx] = fn.mock.calls[0]!;
    expect(args).toEqual({
      params: { project: 'YC' },
      profile: { token: 's3cret-token' },
    });
    expect(ctx.task).toBeUndefined();
    expect(ctx.signal.aborted).toBe(false);

    pending.resolve([
      { id: 'PR-1', title: 'Payment fix', data: { pr: 'https://pr/1' } },
      { id: 2, data: { pr: 'https://pr/2' } },
    ]);
    await t.engine.idle();
    expect(await t.engine.getList('w', 'prs')).toEqual({
      status: 'idle',
      items: [items[0], { id: '2', title: '2', data: { pr: 'https://pr/2' } }],
      fetchedAt: '2026-12-11T00:00:00.000Z',
      taken: [],
    });
    expect(listStatuses(t.stream)).toEqual(['fetching', 'idle']);
    expect(JSON.stringify(t.stream)).not.toContain('s3cret-token');
  });

  it('passes empty settings when no settings provided', async () => {
    const fn = vi.fn<Items>(() => []);
    await open({ use: 'test/issues' }, {}, { plugins: issues(fn) });
    await refresh();
    expect(fn.mock.calls[0]![0]).toEqual({ params: {} });
  });

  it('cancels previous plugin call and saves only new response when source changed', async () => {
    const pending = deferred<ListItem[]>();
    const next = [{ id: 'other', title: 'other', data: 'other' }];
    const fn = vi
      .fn<Items>()
      .mockReturnValueOnce(pending.promise)
      .mockReturnValueOnce(next);
    await open({ use: 'test/issues' }, {}, { plugins: issues(fn) });
    await refresh();
    t.workflows.put(
      'w',
      withList({ use: 'test/issues', params: { project: 'new' } }),
    );
    await refresh();
    pending.resolve(items);
    await t.engine.idle();
    expect(fn).toHaveBeenCalledTimes(2);
    expect(fn.mock.calls[0]![1].signal.aborted).toBe(true);
    expect(await t.engine.getList('w', 'prs')).toMatchObject({
      items: next,
      status: 'idle',
    });
  });

  it('fetches only once even on re-click during fetch', async () => {
    const pending = deferred<never>();
    const fn = vi.fn<Items>(() => pending.promise);
    await open({ use: 'test/issues' }, {}, { plugins: issues(fn) });
    await refresh();
    const again = await refresh();
    expect(again.status).toBe('fetching');
    expect(fn).toHaveBeenCalledOnce();
  });

  it.each([
    [
      'reports the thrown message',
      (): never => {
        throw new Error('Authentication failed');
      },
      'Authentication failed',
    ],
    ['rejects non-array lists', () => ({ id: 1 }), 'array'],
    [
      'reports missing item data',
      () => [{ id: 'a' }],
      'The list returned by test/issues could not be read. Item at index 0 (zero-based): Missing data.',
    ],
  ] as unknown as [string, Items, string][])(
    'keeps error for %s and retains previous list',
    async (_name, fn, reason) => {
      await open({ use: 'test/issues' }, {}, { plugins: issues(fn) });
      await t.deps.lists.set('w', 'prs', {
        items,
        fetchedAt: '2026-12-01T00:00:00.000Z',
      });
      await refresh();
      expect(await t.engine.getList('w', 'prs')).toMatchObject({
        status: 'error',
        error: { message: expect.stringContaining(reason) },
        items,
        fetchedAt: '2026-12-01T00:00:00.000Z',
      });
    },
  );

  it.each([
    [
      'No loaded plugin provides data source',
      { use: 'test/nope' },
      () => problems.pluginSourceMissing('test/nope'),
    ],
    [
      'invalid source params',
      { use: 'test/issues', params: { project: 3 } },
      () =>
        problems.pluginParams('test/issues', [
          {
            code: 'value-type',
            message: '/project must be string',
            params: { path: ['project'], types: ['string'] },
          },
        ]),
    ],
  ])('keeps error for %s without calling', async (_name, from, reason) => {
    const fn = vi.fn<Items>(() => []);
    await open(from, {}, { plugins: issues(fn) });
    await refresh();
    expect(fn).not.toHaveBeenCalled();
    expect(await t.engine.getList('w', 'prs')).toMatchObject({
      status: 'error',
      error: reason(),
    });
  });

  it('keeps error without calling if plugin profile not selected', async () => {
    const fn = vi.fn<Items>(() => []);
    await open(
      { use: 'test/issues' },
      {},
      { plugins: issues(fn, { profile: 'bot' }) },
    );
    await refresh();
    expect(fn).not.toHaveBeenCalled();
    expect((await t.engine.getList('w', 'prs')).error).toEqual(
      problems.profileNotChosen('test/issues'),
    );
  });

  it('rejects ctx.updateTask due to no task changes', async () => {
    let refused: unknown;
    await open(
      { use: 'test/issues' },
      {},
      {
        plugins: issues(async (_args, ctx) => {
          refused = await ctx.updateTask({ title: 'New title' }).then(
            () => null,
            (error: unknown) => error,
          );
          return [];
        }),
      },
    );
    await refresh();
    expect(refused).toBeInstanceOf(Error);
    expect((refused as Error).message).toContain('no associated task');
    expect((await t.engine.getList('w', 'prs')).error).toBeUndefined();
  });

  it('returns notification for workflow without task', async () => {
    await open(
      { use: 'test/issues' },
      {},
      {
        plugins: issues(async (_args, ctx) => {
          await ctx.notify({ title: 'Token expires soon' });
          return [];
        }),
      },
    );
    await refresh();
    expect(t.osNotices).toEqual([
      { kind: 'node', title: 'Token expires soon', body: '', workflow: 'w' },
    ]);
  });

  it('keeps baseline of new item from cron when reloading screen', async () => {
    await open({ use: 'test/issues' }, {}, { plugins: issues(() => items) });
    await t.deps.lists.set('w', 'prs', {
      items: [],
      fetchedAt: '2026-12-01T00:00:00.000Z',
      seen: ['PR-0'],
      seenSource: 'source',
    });
    await refresh();
    expect(await t.deps.lists.get('w', 'prs')).toEqual({
      items,
      fetchedAt: '2026-12-11T00:00:00.000Z',
      seen: ['PR-0'],
      seenSource: 'source',
    });
  });

  it('maintains fetching during writing and handles deletion after write completes', async () => {
    await open({ use: 'test/issues' }, {}, { plugins: issues(() => items) });
    const writing = deferred<void>();
    const resume = deferred<void>();
    const set = t.deps.lists.set.bind(t.deps.lists);
    vi.spyOn(t.deps.lists, 'set').mockImplementation(async (...args) => {
      writing.resolve();
      await resume.promise;
      return set(...args);
    });
    await t.engine.refreshList('w', 'prs');
    await writing.promise;
    const { status } = await t.engine.getList('w', 'prs');
    const deletion = t.engine.deleteWorkflow('w');
    resume.resolve();
    await deletion;
    await t.engine.idle();
    expect(status).toBe('fetching');
    expect(await t.deps.lists.get('w', 'prs')).toBeNull();
    expect(await t.workflows.get('w')).toBeNull();
    await expect(
      stat(path.join(t.paths.workflows, 'w', 'triggers')),
    ).rejects.toMatchObject({ code: 'ENOENT' });
  });

  it('signals ctx.signal when workflow is deleted during fetch and skips writing to deleted folder for late arrivals', async () => {
    const pending = deferred<ListItem[]>();
    let ctx: PluginContext | undefined;
    await open(
      { use: 'test/issues' },
      {},
      {
        plugins: issues((_args, received) => {
          ctx = received;
          return pending.promise;
        }),
      },
    );
    await t.deps.lists.set('w', 'prs', {
      items,
      fetchedAt: '2026-12-01T00:00:00.000Z',
    });
    await refresh();

    await t.engine.deleteWorkflow('w');
    expect(ctx?.signal.aborted).toBe(true);
    pending.resolve(items);
    await t.engine.idle();
    expect(await t.deps.lists.get('w', 'prs')).toBeNull();
    await expect(
      stat(path.join(t.paths.workflows, 'w', 'triggers')),
    ).rejects.toMatchObject({ code: 'ENOENT' });
    await expect(t.engine.getList('w', 'prs')).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });
  });

  it('signals ctx.signal when stopped and discards late arrivals', async () => {
    const pending = deferred<never>();
    let ctx: PluginContext | undefined;
    await open(
      { use: 'test/issues' },
      {},
      {
        plugins: issues((_args, received) => {
          ctx = received;
          return pending.promise;
        }),
      },
    );
    await refresh();
    await t.engine.stop();
    expect(ctx?.signal.aborted).toBe(true);
  });
});

describe('fetches via cron', () => {
  const from: ItemSource = { use: 'test/issues' };
  const scheduled = (
    each?: 'new' | 'all',
    patch: Partial<WorkflowDefinition> = {},
  ) =>
    workflow([agentNode('n1')], {
      triggers: [
        {
          id: 'daily',
          on: 'cron',
          cron: '0 9 * * *',
          from,
          ...(each !== undefined && { each }),
        },
      ],
      ...patch,
    });

  let fetched: ListItem[][];
  async function openCron(
    each?: 'new' | 'all',
    fn?: Items,
  ): Promise<TestEngine> {
    fetched = [];
    t = await createTestEngine({
      workflows: { w: scheduled(each) },
      plugins: issues(
        fn ??
          (() => {
            const next = fetched.shift() ?? [];
            return next;
          }),
      ),
    });
    return t;
  }

  async function tick(list?: ListItem[]): Promise<void> {
    if (list) fetched.push(list);
    t.cron.fire('w/daily');
    await t.engine.idle();
  }

  const item = (id: string): ListItem => ({ id, title: id, data: id });

  it('only retains baseline for first fetched list and does not create tasks', async () => {
    await openCron();
    await tick([item('a'), item('b')]);
    expect(t.tasks.list()).toEqual([]);
    expect(await t.deps.lists.get('w', 'daily')).toEqual({
      items: [item('a'), item('b')],
      fetchedAt: '2026-12-11T00:00:00.000Z',
      seen: ['a', 'b'],
      seenSource: sourceKey(from),
    });
  });

  it('creates a task for each item that was missing in previous cycle from next cycle onward', async () => {
    await openCron();
    await tick([item('a'), item('b')]);
    await tick([item('a'), item('b'), item('c'), item('d')]);
    // The title is not the item's title, but the workflow name and creation timestamp.
    const title = `Test workflow ${localMinute(new Date('2026-12-11T00:00:00.000Z'))}`;
    expect(
      t.tasks.list().map((task) => [task.trigger, task.input, task.title]),
    ).toEqual([
      [
        { id: 'daily', on: 'cron', selection: { mode: 'each', ids: ['c'] } },
        'c',
        title,
      ],
      [
        { id: 'daily', on: 'cron', selection: { mode: 'each', ids: ['d'] } },
        'd',
        title,
      ],
    ]);
    expect((await t.deps.lists.get('w', 'daily'))?.seen).toEqual([
      'a',
      'b',
      'c',
      'd',
    ]);
  });

  it('does not recreate a task if an item returns to list and a task with that ID already exists', async () => {
    await openCron();
    await tick([item('a')]);
    await tick([item('a'), item('b')]);
    await tick([item('a')]);
    await tick([item('a'), item('b')]);
    expect(
      t.tasks.list().map((task) => task.trigger.selection?.ids[0]),
    ).toEqual(['b']);
  });

  it('returns items from the start if each equals all', async () => {
    await openCron('all');
    await tick([item('a'), item('b')]);
    await tick([item('a')]);
    expect(
      t.tasks.list().map((task) => task.trigger.selection?.ids[0]),
    ).toEqual(['a', 'b', 'a']);
  });

  it.each(['UI', 'Cron'])(
    'keeps only saved sources when requesting list from %s',
    async (request) => {
      const getItems = vi.fn<Items>(() => []);
      await openCron('all', getItems);
      const saving = deferred<void>();
      const release = deferred<void>();
      const save = t.workflows.save.bind(t.workflows);
      vi.spyOn(t.workflows, 'save').mockImplementationOnce(async (...args) => {
        saving.resolve();
        await release.promise;
        return save(...args);
      });
      const next = scheduled('all');
      next.triggers[0]!.from = {
        use: 'test/issues',
        params: { project: 'new' },
      };
      if (request === 'UI')
        next.triggers = [
          { id: 'daily', on: 'list', from: next.triggers[0]!.from },
        ];
      const write = t.engine.updateWorkflow('w', next);
      await saving.promise;
      const pending =
        request === 'UI'
          ? t.engine.refreshList('w', 'daily')
          : t.cron.fire('w/daily');
      await new Promise((resolve) => setImmediate(resolve));
      release.resolve();
      await Promise.all([pending, write]);
      await t.engine.idle();
      expect(getItems).toHaveBeenCalledOnce();
      expect(getItems.mock.calls[0]![0].params).toEqual({ project: 'new' });
    },
  );

  it('discards stale results without overwriting the baseline if the source changes during a fetch', async () => {
    const pending = deferred<ListItem[]>();
    const fn = vi
      .fn<Items>()
      .mockReturnValueOnce(pending.promise)
      .mockReturnValueOnce([item('b')]);
    await openCron('all', fn);
    await tick();
    const next = scheduled('all');
    next.triggers[0]!.from = { use: 'test/issues', params: { project: 'new' } };
    t.workflows.put('w', next);
    pending.resolve([item('a')]);
    await t.engine.idle();
    expect(t.tasks.list()).toEqual([]);
    expect(await t.deps.lists.get('w', 'daily')).toBeNull();
    expect(await t.engine.getList('w', 'daily')).toMatchObject({
      status: 'idle',
    });
    await tick();
    expect(
      t.tasks.list().map((task) => task.trigger.selection?.ids[0]),
    ).toEqual(['b']);
  });

  it('skips stale items if the source changes between saving the list and creating tasks', async () => {
    await openCron('all');
    const next = scheduled('all');
    next.triggers[0]!.from = { use: 'test/issues', params: { project: 'new' } };
    const off = t.engine.subscribe((event) => {
      if (event.type === 'list' && event.list.status === 'idle')
        t.workflows.put('w', next);
    });
    await tick([item('a')]);
    off();
    expect(t.tasks.list()).toEqual([]);
  });

  it('does not resend stale values if the fixed list changes during task creation', async () => {
    const fixed = scheduled('all');
    fixed.triggers[0]!.from = { values: ['first'] };
    t = await createTestEngine({ workflows: { w: fixed } });
    const off = t.engine.subscribe((event) => {
      if (event.type === 'task' && event.task.status === 'queued') {
        t.workflows.edit('w', (def) => {
          def.triggers[0]!.from = { values: ['next'] };
        });
      }
    });
    await tick();
    off();
    const created = t.stream.findIndex((event) => event.type === 'task');
    expect(created).toBeGreaterThan(-1);
    const sent = t.stream
      .slice(created)
      .flatMap((event) => (event.type === 'list' ? event.list.items : []));
    expect(sent.map((i) => i.id)).not.toContain('first');
    expect(
      (await t.engine.getList('w', 'daily')).items.map((i) => i.id),
    ).toEqual(['next']);
  });

  it('resets to initial fetch when changing list source', async () => {
    await openCron();
    await tick([item('a')]);
    t.workflows.put(
      'w',
      workflow([agentNode('n1')], {
        triggers: [
          {
            id: 'daily',
            on: 'cron',
            cron: '0 9 * * *',
            from: { use: 'test/issues', params: { project: 'YC' } },
          },
        ],
      }),
    );
    await tick([item('a'), item('b')]);
    expect(t.tasks.list()).toEqual([]);
    expect(await t.deps.lists.get('w', 'daily')).toMatchObject({
      seen: ['a', 'b'],
      seenSource: sourceKey({ use: 'test/issues', params: { project: 'YC' } }),
    });
  });

  it('keeps list error without changing base and continues scheduler', async () => {
    let fail = false;
    await openCron(undefined, () => {
      if (fail) throw new Error('Server error');
      return fetched.shift() ?? [];
    });
    await tick([item('a')]);
    fail = true;
    await tick();
    expect(await t.engine.getList('w', 'daily')).toMatchObject({
      status: 'error',
      error: { code: 'PLUGIN_ERROR', message: 'Server error' },
      items: [item('a')],
    });
    expect((await t.deps.lists.get('w', 'daily'))?.seen).toEqual(['a']);
    fail = false;
    await tick([item('a'), item('b')]);
    expect(
      t.tasks.list().map((task) => task.trigger.selection?.ids[0]),
    ).toEqual(['b']);
    expect(await t.engine.getList('w', 'daily')).toMatchObject({
      status: 'idle',
    });
  });

  it('fetches once and creates once during fetch cycle', async () => {
    const first = deferred<ListItem[]>();
    const second = deferred<ListItem[]>();
    const calls = [first, second];
    const fn = vi.fn<Items>(() => calls.shift()!.promise);
    await openCron(undefined, fn);
    await t.deps.lists.set('w', 'daily', {
      items: [],
      fetchedAt: '2026-12-10T00:00:00.000Z',
      seen: [],
      seenSource: sourceKey(from),
    });
    await tick();
    await tick();
    await expect(t.engine.refreshList('w', 'daily')).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });
    expect(fn).toHaveBeenCalledOnce();
    first.resolve([item('a')]);
    await t.engine.idle();
    expect(
      t.tasks.list().map((task) => task.trigger.selection?.ids[0]),
    ).toEqual(['a']);
  });

  it('allows only the scheduler to request a Cron source and create its tasks', async () => {
    const pending = deferred<ListItem[]>();
    const fn = vi.fn<Items>(() => pending.promise);
    await openCron('all', fn);
    await expect(t.engine.refreshList('w', 'daily')).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });
    await expect(
      t.engine.createTask('w', { trigger: 'daily', items: ['a'] }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
    expect(fn).not.toHaveBeenCalled();
    await tick();
    pending.resolve([item('a')]);
    await t.engine.idle();
    expect(fn).toHaveBeenCalledOnce();
    expect(
      t.tasks.list().map((task) => task.trigger.selection?.ids[0]),
    ).toEqual(['a']);
  });

  it('keeps task list updated with new items on each cycle', async () => {
    t = await createTestEngine({
      workflows: {
        w: workflow([agentNode('n1')], {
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
    t.cron.fire('w/daily');
    await t.engine.idle();
    t.workflows.edit('w', (definition) => {
      definition.triggers[0]!.from = { values: ['web', 'api'] };
    });
    // Since the source has changed, the baseline is reset.
    t.cron.fire('w/daily');
    await t.engine.idle();
    expect(t.tasks.list()).toEqual([]);
    t.workflows.edit('w', (definition) => {
      definition.triggers[0]!.each = 'all';
    });
    t.cron.fire('w/daily');
    await t.engine.idle();
    expect(t.tasks.list().map((task) => task.input)).toEqual(['web', 'api']);
  });

  it('skips item if input cannot be created and retains it', async () => {
    t = await createTestEngine({
      workflows: {
        w: scheduled('all', { input: inputSchema }),
      },
      plugins: issues(() => [
        { id: 'ok', data: { pr: 'https://pr/1' } },
        { id: 'bad', data: { pr: 3 } },
      ]),
    });
    t.cron.fire('w/daily');
    await t.engine.idle();
    expect(
      t.tasks.list().map((task) => task.trigger.selection?.ids[0]),
    ).toEqual(['ok']);
    expect(t.logs).toEqual([
      {
        message: 'Cron job w/daily could not create a task for item bad.',
        error: expect.objectContaining({ code: 'INVALID' }),
      },
    ]);
  });
});

describe('determines task creation method for start block', () => {
  it.each(['each', 'batch'] as const)(
    'handles agent and data source with same ID independently in %s mode',
    async (taskMode) => {
      let result: ListItem[] = [];
      const cron = { on: 'cron', cron: '0 9 * * *', each: 'new' } as const;
      await open(
        { use: 'test/issues' },
        {
          input: inputSchema,
          taskMode,
          triggers: [
            {
              ...cron,
              id: 'a',
              from: {
                agent: { agent: 'claude', model: 'fast', prompt: 'PR list' },
              },
            },
            { ...cron, id: 'b', from: { use: 'test/issues' } },
          ],
        },
        { plugins: issues(() => result) },
      );
      async function tick(a: ListItem[], b: ListItem[]) {
        result = b;
        t.cron.fire('w/a');
        t.cron.fire('w/b');
        await t.engine.idle();
        const run = t.adapter.runs.find(
          (r) => !r.closed && r.options.systemPrompt === prompts.listSystem,
        )!;
        expect(
          await t.engine.declareDone(run.runId, JSON.stringify(a)),
        ).toEqual({ ok: true });
        run.tryStop();
        await t.engine.idle();
      }
      await tick([], []);
      expect(t.tasks.list()).toHaveLength(0);
      const more = [
        ...items,
        { id: 'PR-3', title: 'Docs', data: { pr: 'https://pr/3' } },
      ];
      await tick(more, items);
      for (const [id, values] of [
        ['a', more],
        ['b', items],
      ] as const) {
        const tasks = t.tasks.list().filter((task) => task.trigger.id === id);
        const ids = values.map((item) => item.id);
        const data = values.map((item) => item.data);
        expect((await t.engine.getList('w', id)).taken).toEqual(
          expect.arrayContaining(ids),
        );
        if (taskMode === 'batch') {
          expect(tasks).toMatchObject([
            { trigger: { selection: { mode: taskMode, ids } }, input: data },
          ]);
        } else {
          expect(
            tasks.map((task) => task.trigger.selection?.ids[0]).sort(),
          ).toEqual(ids);
          expect(tasks.map((task) => task.input)).toEqual(
            expect.arrayContaining(data),
          );
        }
      }
      await tick([], []);
      await tick(more, more);
      const tasks = t.tasks.list();
      expect(tasks).toHaveLength(taskMode === 'batch' ? 3 : 6);
      expect(
        tasks.filter((task) => task.trigger.id === 'b').at(-1)?.input,
      ).toEqual(taskMode === 'batch' ? [more[2]!.data] : more[2]!.data);
    },
  );

  it('retries next cycle without updating baseline if batch input fails', async () => {
    let result: ListItem[] = [];
    await open(
      { use: 'test/issues' },
      { input: inputSchema, taskMode: 'batch' },
      { plugins: issues(() => result) },
      { on: 'cron', cron: '0 9 * * *' },
    );
    async function tick() {
      t.cron.fire('w/prs');
      await t.engine.idle();
    }
    await tick();
    result = [items[0]!, { ...items[1]!, data: {} }];
    await tick();
    expect(t.tasks.list()).toHaveLength(0);
    expect(await t.engine.getList('w', 'prs')).toMatchObject({
      status: 'error',
      error: { message: expect.stringContaining('PR-2') },
    });
    result = items;
    await tick();
    expect(t.tasks.list()).toMatchObject([
      { input: items.map((item) => item.data) },
    ]);
  });

  it('maps selected items in order and wraps single input in array', async () => {
    await open(
      { use: 'test/issues' },
      { taskMode: 'batch' },
      {},
      { input: 'item.pr' },
    );
    await t.deps.lists.set('w', 'prs', {
      items,
      fetchedAt: '2026-12-10T00:00:00.000Z',
    });
    const selected = (ids: string[]) =>
      t.engine.createTask('w', { trigger: 'prs', items: ids });
    for (const ids of [[], ['PR-1', 'PR-1']])
      await expect(selected(ids)).rejects.toMatchObject({ code: 'INVALID' });
    await expect(selected(['PR-1', 'nope'])).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });
    expect(t.tasks.list()).toHaveLength(0);
    expect((await selected(['PR-2', 'PR-1'])).input).toEqual([
      'https://pr/2',
      'https://pr/1',
    ]);
    expect(
      (await t.engine.createTask('w', { trigger: 'manual', input: 'hello' }))
        .input,
    ).toEqual(['hello']);
  });
});

describe('fetches via agent', () => {
  const source = {
    agent: {
      agent: 'claude',
      prompt: 'Find PRs waiting for review',
      model: 'fast',
      permission: 'plan',
    },
  } satisfies ItemSource;

  async function refresh() {
    await t.engine.refreshList('w', 'prs');
    await t.engine.idle();
    return t.adapter.last;
  }

  it('uses the list model’s own effort and blocks an unsupported level before launch', async () => {
    await open({ agent: { ...source.agent, effort: 'low' } });
    t.adapter.modelList = [{ id: 'fast', label: 'Fast', efforts: ['low'] }];
    const run = await refresh();
    expect(run.options.effort).toBe('low');
    await t.engine.declareDone(run.runId, '[]');
    run.tryStop();
    await t.engine.idle();
    t.workflows.put(
      'w',
      withList({ agent: { ...source.agent, effort: 'high' } }),
    );
    await refresh();
    expect(t.adapter.runs).toHaveLength(1);
    expect(await t.engine.getList('w', 'prs')).toMatchObject({
      status: 'error',
      error: { code: 'unsupported-effort' },
    });
  });

  it('does not request retry from previous execution after list validation ends', async () => {
    await open(source, { input: inputSchema });
    const run = await refresh();
    const get = t.workflows.get.bind(t.workflows);
    vi.spyOn(t.workflows, 'get').mockImplementationOnce((key) => {
      run.turnEnd();
      return get(key);
    });
    await expect(
      t.engine.declareDone(run.runId, '[{"id":"x","data":{}}]'),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  it.each(['missing', 'replaced', 'unreadable'])(
    'rejects completion when the live list source is %s and accepts a retry after repair',
    async (problem) => {
      await open(source);
      const run = await refresh();
      if (problem === 'unreadable') t.workflows.breakFile('w', 'Broken file');
      else
        t.workflows.edit('w', (definition) => {
          if (problem === 'missing') definition.triggers.pop();
          else definition.triggers[1]!.from = { values: ['changed'] };
        });
      await expect(t.engine.declareDone(run.runId, '[]')).rejects.toMatchObject(
        {
          code: 'INVALID',
          diagnostic:
            problem === 'unreadable'
              ? problems.workflowUnreadable('w', 'Broken file')
              : problems.listChanged('w', 'prs'),
        },
      );
      expect(run.tryStop()).toBe(prompts.listReminder);
      t.workflows.put('w', withList(source));
      await expect(
        t.engine.declareDone(run.runId, JSON.stringify(items)),
      ).resolves.toEqual({ ok: true });
      expect(run.tryStop()).toBeNull();
      await t.engine.idle();
      expect((await t.engine.getList('w', 'prs')).items).toEqual(items);
    },
  );

  it('closes previous list agent and rejects completion declaration on new source request', async () => {
    await open(source);
    const run = await refresh();
    t.workflows.put(
      'w',
      withList({ agent: { ...source.agent, prompt: 'New list' } }),
    );
    const next = await refresh();
    expect(run.closed).toBe(true);
    expect(next).not.toBe(run);
    expect(next.sent[0]).toContain('New list');
    await expect(t.engine.declareDone(run.runId, '[]')).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });
    expect(await t.engine.declareDone(next.runId, '[]')).toEqual({ ok: true });
    next.tryStop();
    await t.engine.idle();
    expect((await t.engine.getList('w', 'prs')).status).toBe('idle');
  });

  it('separates list system prompt and start message, saves completion declaration', async () => {
    await open(source, { input: inputSchema });
    const run = await refresh();
    // Uses the workspace from the trigger folder.
    const cwd = path.join(
      t.paths.workflows,
      'w',
      'triggers',
      'prs',
      'workspace',
    );
    expect(run.options).toMatchObject({
      cwd,
      systemPrompt: prompts.listSystem,
      denyMessage: prompts.listToolDenied,
      model: 'fast',
      permissionMode: 'plan',
    });
    expect((await stat(cwd)).isDirectory()).toBe(true);
    expect(run.options.env[RUN_ID_ENV]).toMatch(/^run_/);
    expect(run.options.env.YES_CHEF_RUN_KIND).toBe('list');
    expect(run.options.allowCli).toBeFalsy();
    expect(run.options.env).not.toHaveProperty('YES_CHEF_CHAT_ID');
    await expect(
      t.engine.getRunContext(run.runId, 'summary'),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
    expect(run.sent).toEqual([
      prompts.listStart({
        workflow: 'PR review',
        inputSchema,
        prompt: 'Find PRs waiting for review',
      }),
    ]);
    await expect(
      t.engine.declareDone(run.runId, JSON.stringify(items)),
    ).resolves.toEqual({ ok: true });
    expect(run.tryStop()).toBeNull();
    await t.engine.idle();
    expect(run.closed).toBe(true);
    expect(await t.engine.getList('w', 'prs')).toMatchObject({
      status: 'idle',
      items,
    });
    // Declarations after completion are not received.
    await expect(t.engine.declareDone(run.runId, '[]')).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });
  });

  it('keeps agent running list from deletion as CONFLICT and removes after completion', async () => {
    await open(source, { input: inputSchema });
    const run = await refresh();
    const workspace = run.options.cwd;

    await expect(t.engine.deleteWorkflow('w')).rejects.toMatchObject({
      code: 'CONFLICT',
      message: expect.stringContaining(
        'agent to finish fetching the trigger list',
      ),
    });
    expect(await t.workflows.get('w')).not.toBeNull();
    expect((await stat(workspace)).isDirectory()).toBe(true);
    expect(run.closed).toBe(false);

    await t.engine.declareDone(run.runId, JSON.stringify(items));
    run.tryStop();
    await t.engine.idle();
    await t.engine.deleteWorkflow('w');
    expect(await t.workflows.get('w')).toBeNull();
    await expect(stat(workspace)).rejects.toMatchObject({ code: 'ENOENT' });
  });

  it('notifies connection on trigger data input and checks declaration with new input', async () => {
    await open(
      source,
      { input: inputSchema },
      {},
      { inputs: { pr: 'item.url' } },
    );
    const run = await refresh();
    expect(run.sent).toEqual([
      prompts.listStart({
        workflow: 'PR review',
        inputSchema,
        links: { inputs: { pr: 'item.url' } },
        prompt: 'Find PRs waiting for review',
      }),
    ]);
    const missing = t.engine.declareDone(
      run.runId,
      JSON.stringify([{ id: 'PR-1', data: { pr: 'https://pr/1' } }]),
    );
    await expect(missing).rejects.toMatchObject({
      code: 'INVALID',
      diagnostic: {
        code: 'INPUT_BINDING',
        params: {
          field: 'pr',
          cause: {
            code: 'ITEM_PROPERTY_MISSING',
            params: { id: 'PR-1', ref: 'item.url', property: 'url' },
          },
        },
      },
    });
    await expect(
      t.engine.declareDone(
        run.runId,
        JSON.stringify([{ id: 'PR-1', data: { url: 'https://pr/1' } }]),
      ),
    ).resolves.toEqual({ ok: true });
  });

  it('rejects invalid declaration with reason and prompts agent to fix', async () => {
    await open(source, { input: inputSchema });
    const run = await refresh();
    await expect(t.engine.declareDone(run.runId, 'List')).rejects.toMatchObject(
      {
        code: 'INVALID',
        diagnostic: { code: 'OUTPUT_NOT_JSON' },
      },
    );
    await expect(t.engine.declareDone(run.runId, '{}')).rejects.toMatchObject({
      code: 'INVALID',
      diagnostic: {
        code: 'INVALID_LIST',
        message: 'The list must be an array of items.',
      },
    });
    await expect(
      t.engine.declareDone(
        run.runId,
        JSON.stringify([{ id: 'PR-1', data: { pr: 1 } }]),
      ),
    ).rejects.toMatchObject({
      code: 'INVALID',
      diagnostic: problems.itemInput('PR-1', [
        {
          code: 'value-type',
          message: '/pr must be string',
          params: { path: ['pr'], types: ['string'] },
        },
      ]),
    });
    await expect(t.engine.declareAsk(run.runId)).rejects.toMatchObject({
      code: 'INVALID',
      diagnostic: { code: 'LIST_ASK', message: prompts.listAsk },
    });
    // No incoming declaration is received. thus, prevent midstream processing.
    expect(run.handlers.onStop()).toBe(prompts.listReminder);
  });

  it('rejects if no declaration after two requests', async () => {
    await open(source);
    const run = await refresh();
    expect(run.tryStop()).toBe(prompts.listReminder);
    expect(run.tryStop()).toBe(prompts.listReminder);
    expect(run.tryStop()).toBeNull();
    await t.engine.idle();
    expect(await t.engine.getList('w', 'prs')).toMatchObject({
      status: 'error',
      error: problems.noDeclaration(),
    });
  });

  it('requests message after turn ends for agents without stop hook', async () => {
    await open(
      source,
      {},
      {
        adapters: [new FakeAdapter({ supports: { stopHook: false } })],
      },
    );
    const run = await refresh();
    run.turnEnd();
    expect(run.sent.at(-1)).toBe(prompts.listReminder);
    await t.engine.declareDone(run.runId, '[]');
    run.turnEnd();
    await t.engine.idle();
    expect(await t.engine.getList('w', 'prs')).toMatchObject({
      status: 'idle',
      items: [],
    });
  });

  it('rejects on turn error or process end', async () => {
    await open(source);
    const first = await refresh();
    first.turnFailed('Limit');
    await t.engine.idle();
    expect((await t.engine.getList('w', 'prs')).error).toEqual(
      problems.turnFailed('Limit'),
    );
    const second = await refresh();
    second.emit({ type: 'closed', message: 'killed' });
    await t.engine.idle();
    expect((await t.engine.getList('w', 'prs')).error).toEqual(
      problems.processClosed('killed'),
    );
  });

  it('denies tool usage approval and does not query like node execution', async () => {
    await open(source);
    const run = await refresh();
    await expect(run.requestApproval('a1', 'Bash').answer).resolves.toBe(false);
    await expect(
      run.handlers.onQuestion({
        id: 'q',
        tool: 'AskUserQuestion',
        questions: [
          {
            header: 'Answer',
            question: 'input',
            options: [],
            allowCustom: true,
          },
        ],
        signal: new AbortController().signal,
      }),
    ).resolves.toBeNull();
    expect(() => t.engine.getTaskByRunId(run.runId)).toThrow(
      expect.objectContaining({ code: 'NOT_FOUND' }),
    );
  });

  it('does not grab concurrent execution slot', async () => {
    await open(source, {}, { config: { maxConcurrentAgents: 1 } });
    await t.engine.createTask('w', { trigger: 'manual', input: 'x' });
    await refresh();
    expect(t.adapter.runs).toHaveLength(2);
    const second = await t.engine.createTask('w', {
      trigger: 'manual',
      input: 'y',
    });
    expect(second.status).toBe('queued');
  });

  it('rejects if agent is invalid', async () => {
    await open({ agent: { ...source.agent, agent: 'nope' } });
    await t.engine.refreshList('w', 'prs');
    await t.engine.idle();
    expect(await t.engine.getList('w', 'prs')).toMatchObject({
      status: 'error',
      error: problems.unknownAgent('nope'),
    });
  });
});

it('closes agent list and cleans declaration path on adapter send exception', async () => {
  await open({ agent: { agent: 'claude', model: 'sonnet', prompt: 'List' } });
  t.adapter.sendError = new Error('Send failed');
  await t.engine.refreshList('w', 'prs');
  await t.engine.idle();
  const run = t.adapter.last;
  expect(run.closes).toBe(1);
  expect(await t.engine.getList('w', 'prs')).toMatchObject({
    status: 'error',
    error: problems.turnFailed('Send failed'),
  });
  await expect(t.engine.declareAsk(run.runId)).rejects.toMatchObject({
    code: 'NOT_FOUND',
  });
});
