import { afterEach, expect, it, vi } from 'vitest';
import type {
  ListItem,
  TriggerDefinition,
  WorkflowDefinition,
} from '@yes-chef/workflow';
import { fixedClock, testPlugin } from '../test-support/fakes.js';
import {
  createTestEngine,
  deferred,
  type TestEngine,
} from '../test-support/test-engine.js';
import { agentNode, workflow } from '../test-support/workflows.js';

let t: TestEngine;
afterEach(async () => {
  await t.cleanup();
});

const at = (hour: number, minute: number, second = 0) =>
  new Date(2026, 11, 24, hour, minute, second).toISOString();
const fixed: TriggerDefinition = {
  id: 'daily',
  on: 'cron',
  cron: '*/10 * * * *',
  input: { value: 'check' },
};
const list: TriggerDefinition = {
  id: 'daily',
  on: 'cron',
  cron: fixed.cron,
  from: { use: 'test/issues' },
  each: 'all',
};
const picker: TriggerDefinition = { id: 'pick', on: 'list', from: list.from };
const item = (id: string) => ({ id, title: id, data: id });

async function open(
  trigger = fixed,
  fetch = (): ListItem[] | Promise<ListItem[]> => [],
  patch: Partial<WorkflowDefinition> = {},
) {
  t = await createTestEngine({
    clock: fixedClock(at(14, 4)),
    workflows: {
      w: workflow([agentNode('n')], { triggers: [trigger], ...patch }),
    },
    plugins: [testPlugin({ sources: { issues: { items: fetch } } })],
  });
}
const status = async () => (await t.engine.getCron('w'))[0]!;
const preview = (period: Parameters<TestEngine['engine']['previewCron']>[2]) =>
  t.engine.previewCron('w', 'daily', period);
const pause = (startAt = at(14, 4), endAt: string | null = null) =>
  t.engine.setCronPause('w', 'daily', { pause: { startAt, endAt } });
const resume = () => t.engine.setCronPause('w', 'daily', { pause: null });
async function fire(minutes: number) {
  t.clock.advance(minutes * 60_000);
  t.cron.fire('w/daily');
  await t.engine.idle();
}

it('uses the real calendar for each preset and counts only [start, end)', async () => {
  await open();
  expect(await status()).toEqual({
    trigger: 'daily',
    lastRunAt: null,
    nextRunAt: at(14, 10),
    runningAt: null,
    recent: [],
    pause: null,
  });
  expect(await preview('once')).toMatchObject({
    pause: { startAt: at(14, 4), endAt: at(14, 20) },
    firstAt: at(14, 10),
    count: 1,
  });
  expect(await preview('hour')).toMatchObject({
    pause: { endAt: at(15, 4) },
    count: 6,
  });
  expect(await preview('today')).toMatchObject({
    pause: { endAt: at(24, 0) },
    count: 59,
  });
  expect(await preview('hold')).toMatchObject({
    pause: { endAt: null },
    count: null,
  });
  expect(
    await preview({ startAt: at(14, 30), endAt: at(15, 5) }),
  ).toMatchObject({ firstAt: at(14, 30), count: 4 });
  expect(
    await preview({ startAt: at(14, 30), endAt: at(15, 0) }),
  ).toMatchObject({ count: 3 });
  expect((await status()).pause).toBeNull();
});

it('does not approximate a weekend or a variable-length month with a fixed interval', async () => {
  await open({ ...fixed, cron: '0 9 * * 1-5' });
  expect(await preview('once')).toMatchObject({
    firstAt: at(33, 0),
    pause: { endAt: at(105, 0) },
    count: 1,
  });
  await t.engine.updateWorkflow(
    'w',
    workflow([agentNode('n')], { triggers: [{ ...fixed, cron: '0 9 1 * *' }] }),
  );
  const first = (month: number) => new Date(2027, month, 1, 9).toISOString();
  expect(await preview({ startAt: first(0), endAt: first(2) })).toMatchObject({
    count: 2,
    firstAt: first(0),
  });
});

it('rejects invalid windows and stale one-shot confirmation without moving it to a different run', async () => {
  await open();
  await expect(pause(at(15, 0), at(14, 10))).rejects.toMatchObject({
    code: 'INVALID',
  });
  await expect(pause(at(14, 5), at(14, 10))).rejects.toMatchObject({
    diagnostic: { code: 'CRON_EMPTY' },
  });
  const once = await preview('once');
  await fire(6);
  await expect(
    t.engine.setCronPause('w', 'daily', {
      pause: once.pause,
      firstAt: once.firstAt!,
    }),
  ).rejects.toMatchObject({ code: 'CONFLICT' });
  await expect(
    t.engine.previewCron('w', 'other', 'hour'),
  ).rejects.toMatchObject({ code: 'NOT_FOUND' });
  expect((await status()).pause).toBeNull();
});

it('keeps the scheduler registered, skips fixed input and resumes at the exact end after restart', async () => {
  await open();
  expect((await pause(at(14, 20), at(14, 40))).nextRunAt).toBe(at(14, 10));
  await fire(6);
  expect((await status()).nextRunAt).toBe(at(14, 40));
  await fire(10);
  t = await t.restart();
  expect(t.cron.entries).toEqual([{ key: 'w/daily', cron: fixed.cron }]);
  expect(await status()).toMatchObject({
    pause: { endAt: at(14, 40) },
    lastRunAt: at(14, 10),
    nextRunAt: at(14, 40),
  });
  await fire(10);
  expect(t.tasks.list()).toHaveLength(1);
  await fire(10);
  expect(t.tasks.list()).toHaveLength(2);
  expect((await status()).recent.map((x) => x.result.kind)).toEqual([
    'completed',
    'skipped',
    'skipped',
    'completed',
  ]);
  expect(await status()).toMatchObject({ pause: null, nextRunAt: at(14, 50) });
});

it('skips before fetching and keeps manual selections independent of both Cron baselines', async () => {
  let items = [item('A')];
  const fetch = vi.fn(() => items);
  const nightly = { ...list, each: 'new' as const };
  await open(nightly, fetch, {
    triggers: [nightly, { ...nightly, id: 'second' }, picker],
  });
  const second = async () => {
    t.cron.fire('w/second');
    await t.engine.idle();
  };
  await fire(6);
  await second();
  expect((await status()).recent[0]?.result).toEqual({
    kind: 'completed',
    created: 0,
  });
  await pause(at(14, 10));
  items = [item('A'), item('B')];
  await fire(10);
  expect(fetch).toHaveBeenCalledTimes(2);
  expect((await status()).nextRunAt).toBeNull();
  await t.engine.refreshList('w', 'pick');
  await t.engine.idle();
  await t.engine.createTask('w', { trigger: 'pick', items: ['B'] });
  await second();
  expect((await t.deps.lists.get('w', 'daily'))?.seen).toEqual(['A']);
  expect((await t.deps.lists.get('w', 'second'))?.seen).toEqual(['A', 'B']);
  expect((await status()).recent).toHaveLength(2);
  expect((await resume()).nextRunAt).toBe(at(14, 30));
  await fire(10);
  await second();
  items = [];
  await fire(10);
  await second();
  items = [item('B')];
  await fire(10);
  await second();
  expect(
    t.tasks
      .list()
      .map((x) => [x.trigger.id, x.trigger.on, x.input])
      .sort(),
  ).toEqual([
    ['daily', 'cron', 'B'],
    ['pick', 'list', 'B'],
    ['second', 'cron', 'B'],
  ]);
  for (const entry of await t.engine.getCron('w')) {
    expect(
      entry.recent.filter(
        (r) => r.result.kind === 'completed' && r.result.created === 1,
      ),
    ).toHaveLength(1);
    expect(entry.recent.at(-1)?.result).toEqual({
      kind: 'completed',
      created: 0,
    });
  }
});

it('allows a slow lookup to complete after pause, with no new fetch and no lost pause or history', async () => {
  const pending = deferred<ListItem[]>();
  const fetch = vi.fn(() => pending.promise);
  await open(list, fetch);
  await fire(6);
  expect((await status()).runningAt).toBe(at(14, 10));
  t.clock.advance(2 * 60_000);
  await pause(at(14, 12));
  await fire(8);
  expect(fetch).toHaveBeenCalledOnce();
  expect((await status()).recent[0]?.result).toEqual({
    kind: 'skipped',
    reason: 'paused',
  });
  pending.resolve([item('A'), item('B')]);
  await t.engine.idle();
  expect(t.tasks.list()).toHaveLength(2);
  expect((await t.deps.lists.get('w', 'daily'))?.seen).toEqual(['A', 'B']);
  expect(await status()).toEqual({
    trigger: 'daily',
    runningAt: null,
    nextRunAt: null,
    lastRunAt: at(14, 10),
    pause: { startAt: at(14, 12), endAt: null },
    recent: [
      { scheduledAt: at(14, 10), result: { kind: 'completed', created: 2 } },
      {
        scheduledAt: at(14, 20),
        result: { kind: 'skipped', reason: 'paused' },
      },
    ],
  });
  expect(t.stream.filter((e) => e.type === 'cron').at(-1)).toMatchObject({
    status: await status(),
  });
});

it('does not promote a pending manual refresh to automatic during a pause', async () => {
  const pending = deferred<ListItem[]>();
  await open(list, () => pending.promise, { triggers: [list, picker] });
  await t.engine.refreshList('w', 'pick');
  await pause();
  await fire(6);
  pending.resolve([item('A')]);
  await t.engine.idle();
  expect(t.tasks.list()).toHaveLength(0);
  expect((await t.deps.lists.get('w', 'daily'))?.seen).toBeUndefined();
  expect((await status()).lastRunAt).toBeNull();
});

it('counts a batch once, and marks overlapping cycles busy', async () => {
  const pending = deferred<ListItem[]>();
  const fetch = vi.fn(() => pending.promise);
  await open(list, fetch, { taskMode: 'batch' });
  await fire(6);
  await fire(10);
  pending.resolve([item('A'), item('B')]);
  await t.engine.idle();
  expect(fetch).toHaveBeenCalledOnce();
  expect(t.tasks.list()).toHaveLength(1);
  expect((await status()).recent.map((x) => x.result)).toEqual([
    { kind: 'completed', created: 1 },
    { kind: 'skipped', reason: 'busy' },
  ]);
});

it('records partial creation and source failures without confusing them with task failures', async () => {
  let broken = false;
  await open(
    list,
    () => {
      if (broken) throw Error('source unavailable');
      return [item('ok'), { id: 'bad', title: 'bad', data: 12 }];
    },
    { input: { type: 'string' } },
  );
  await fire(6);
  expect((await status()).recent[0]?.result).toMatchObject({
    kind: 'failed',
    created: 1,
    failed: 1,
  });
  broken = true;
  await fire(10);
  t = await t.restart();
  const recent = (await status()).recent;
  expect(recent[1]?.result).toMatchObject({
    kind: 'failed',
    created: 0,
    error: { message: expect.stringContaining('source unavailable') },
  });
});

it('bounds history without losing the last run, resets on trigger removal and never replays skipped cycles', async () => {
  await open();
  await fire(6);
  await pause(at(14, 10));
  for (let i = 0; i < 21; i++) await fire(10);
  expect(await status()).toMatchObject({
    lastRunAt: at(14, 10),
    nextRunAt: null,
  });
  expect((await status()).recent).toHaveLength(18);
  expect(t.tasks.list()).toHaveLength(1);
  await t.engine.updateWorkflow(
    'w',
    workflow([agentNode('n')], { triggers: [{ id: 'daily', on: 'manual' }] }),
  );
  expect(await t.engine.getCron('w')).toEqual([]);
  await t.engine.updateWorkflow(
    'w',
    workflow([agentNode('n')], { triggers: [fixed] }),
  );
  expect(await status()).toMatchObject({
    lastRunAt: null,
    pause: null,
    recent: [],
  });
});
