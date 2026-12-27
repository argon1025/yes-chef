import type { Cron, CronCallback, CronOptions } from 'croner';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { TriggerDefinition, WorkflowDefinition } from '@yes-chef/workflow';
import type { ValidateContext } from '../workflow/types.js';
import { checkCron, createCronScheduler } from './scheduler.js';
import { cronKind } from './cron.js';
import type { CronScheduler } from './types.js';

/** Cron job created by the scheduler. This gathers evidence that it does not recreate the same schedule. */
const created = vi.hoisted(() => [] as Cron[]);

vi.mock('croner', async (importOriginal) => {
  const croner = await importOriginal<typeof import('croner')>();
  return {
    ...croner,
    Cron: class extends croner.Cron {
      constructor(pattern: string, options: CronOptions, fn: CronCallback) {
        super(pattern, options, fn);
        created.push(this);
      }
    },
  };
});

/** Local time on December 2026, day 14. Day 14 is a Monday. */
const at = (day: number, hour: number, minute = 0, second = 0) =>
  new Date(2026, 11, day, hour, minute, second);

/** Advances a fake clock to `date`, triggering all timers in between. */
const advanceTo = (date: Date) =>
  vi.advanceTimersByTimeAsync(date.getTime() - Date.now());

describe('checkCron', () => {
  it('accepts standard 5-field cron format', () => {
    for (const expression of [
      '0 9 * * 1-5',
      '*/15 * * * *',
      '0 0 1 * *',
      '30 18 * * MON-FRI',
    ]) {
      expect(checkCron(expression)).toBeNull();
    }
  });

  it('returns empty schedule for empty cron', () => {
    expect(checkCron('')).toEqual(expect.any(String));
    expect(checkCron('   ')).toEqual(expect.any(String));
  });

  it('returns error for malformed cron', () => {
    for (const expression of ['0 9 * *', 'Every morning', '61 * * * *']) {
      expect(checkCron(expression)).toMatch(
        /^Could not parse the cron expression/,
      );
    }
  });

  it('rejects a single date as not periodic', () => {
    expect(checkCron('2026-12-14T09:00:00')).toEqual(expect.any(String));
  });
});

describe('cronKind', () => {
  const trigger = (
    more: Partial<TriggerDefinition> = {},
  ): TriggerDefinition => ({
    id: 'daily',
    on: 'cron',
    cron: '0 9 * * 1-5',
    ...more,
  });

  const definition = (input?: WorkflowDefinition['input']) =>
    ({
      version: 1,
      ui: { icon: { name: 'workflow', color: 'grey' } },
      name: 'Daily check',
      ...(input && { input }),
      triggers: [],
      start: 'n1',
      nodes: [],
      edges: [],
    }) satisfies WorkflowDefinition;

  const context: ValidateContext = {
    agents: ['claude'],
    pluginNodes: [],
    pluginSources: [],
    profiles: [],
    checkCron: (expression) =>
      expression === 'invalid expression' ? 'unreadable expression' : null,
    checkTrigger: () => [],
  };

  const schema = {
    type: 'object',
    properties: { pr: { type: 'string' } },
    required: ['pr'],
  };

  it('validates cron expression against definition', () => {
    expect(cronKind.schedule?.(trigger())).toBe('0 9 * * 1-5');
  });

  it('returns empty cron when no cron expression is defined', () => {
    expect(cronKind.schedule?.(trigger({ cron: undefined }))).toBe('');
    expect(checkCron('')).not.toBeNull();
  });

  describe('performs definition validation', () => {
    it('accepts a valid cron expression and fixed input', () => {
      expect(
        cronKind.check?.(
          trigger({ input: { value: { pr: 'https://pr/1' } } }),
          definition(schema),
          context,
        ),
      ).toEqual([]);
    });

    it('returns error when no cron expression is provided', () => {
      expect(
        cronKind.check?.(trigger({ cron: undefined }), definition(), context),
      ).toEqual([
        {
          level: 'error',
          code: 'cron',
          path: ['cron'],
          message: expect.any(String),
        },
      ]);
    });

    it('returns an error with a reason when cron expression is invalid', () => {
      expect(
        cronKind.check?.(
          trigger({ cron: 'invalid expression' }),
          definition(),
          context,
        ),
      ).toEqual([
        {
          level: 'error',
          code: 'cron',
          path: ['cron'],
          message: expect.stringContaining('unreadable expression'),
        },
      ]);
    });

    it('returns an error with a location when fixed input does not match workflow input schema', () => {
      expect(
        cronKind.check?.(
          trigger({ input: { value: { pr: 3 } } }),
          definition(schema),
          context,
        ),
      ).toEqual([
        {
          level: 'error',
          code: 'cron-input',
          path: ['input'],
          params: {
            detail: [
              {
                code: 'value-type',
                message: '/pr must be string',
                params: { path: ['pr'], types: ['string'] },
              },
            ],
          },
          message: expect.stringContaining('/pr'),
        },
      ]);
    });

    it('returns an error when fixed input is missing despite input schema presence', () => {
      expect(
        cronKind.check?.(trigger(), definition(schema), context),
      ).toMatchObject([{ level: 'error', code: 'cron-input' }]);
    });

    it('passes fixed input as text when no input schema exists regardless of value', () => {
      for (const value of [null, 'Scheduled check', 3, { pr: 1 }]) {
        expect(
          cronKind.check?.(
            trigger({ input: { value } }),
            definition(),
            context,
          ),
        ).toEqual([]);
      }
      expect(cronKind.check?.(trigger(), definition(), context)).toEqual([]);
    });

    it('keeps input from list source and does not validate fixed input', () => {
      expect(
        cronKind.check?.(
          trigger({ from: { values: ['a'] }, input: 'item' }),
          definition(schema),
          context,
        ),
      ).toEqual([]);
    });

    it('does not validate fixed input when input is not a fixed value and trigger fields are present', () => {
      expect(
        cronKind.check?.(
          trigger({ input: 'item.url' }),
          definition(schema),
          context,
        ),
      ).toEqual([]);
    });

    it('reports both issues when cron and fixed input are invalid', () => {
      expect(
        cronKind
          .check?.(
            trigger({ cron: 'invalid expression' }),
            definition(schema),
            context,
          )
          .map((issue) => issue.code),
      ).toEqual(['cron', 'cron-input']);
    });
  });
});

describe('createCronScheduler', () => {
  const schedulers: CronScheduler[] = [];
  const start = (onFire: (key: string) => void) => {
    const scheduler = createCronScheduler(onFire);
    schedulers.push(scheduler);
    return scheduler;
  };

  beforeEach(() => {
    vi.useFakeTimers({ now: at(14, 8, 59) });
    created.length = 0;
  });

  afterEach(() => {
    for (const scheduler of schedulers.splice(0)) scheduler.stop();
    vi.useRealTimers();
  });

  it('triggers onFire with the key of the schedule when time matches', async () => {
    const onFire = vi.fn();
    start(onFire).sync([
      { key: 'wf1/t1', cron: '0 9 * * 1-5' },
      { key: 'wf2/t1', cron: '30 9 * * *' },
    ]);

    await advanceTo(at(14, 8, 59, 59));
    expect(onFire).not.toHaveBeenCalled();

    await advanceTo(at(14, 9));
    expect(onFire.mock.calls).toEqual([['wf1/t1']]);

    await advanceTo(at(14, 9, 30));
    expect(onFire.mock.calls).toEqual([['wf1/t1'], ['wf2/t1']]);
  });

  it('triggers repeatedly on each schedule cycle', async () => {
    const onFire = vi.fn();
    start(onFire).sync([{ key: 'wf/t1', cron: '0 9 * * 1-5' }]);

    // Five weekday occurrences this week and one at the next Monday morning.
    await advanceTo(at(21, 9));
    expect(onFire).toHaveBeenCalledTimes(6);
  });

  it('skips past schedules before enabling and triggers from the next cycle', async () => {
    // The app starts at 9:30, after the 9:00 run was due.
    vi.setSystemTime(at(14, 9, 30));
    const onFire = vi.fn();
    start(onFire).sync([{ key: 'wf/t1', cron: '0 9 * * 1-5' }]);

    await advanceTo(at(15, 8, 59, 59));
    expect(onFire).not.toHaveBeenCalled();

    await advanceTo(at(15, 9));
    expect(onFire).toHaveBeenCalledTimes(1);
  });

  it('returns the cycle for missing keys', async () => {
    const onFire = vi.fn();
    const scheduler = start(onFire);
    scheduler.sync([
      { key: 'a', cron: '0 9 * * *' },
      { key: 'b', cron: '0 9 * * *' },
    ]);
    scheduler.sync([{ key: 'a', cron: '0 9 * * *' }]);

    await advanceTo(at(14, 9));
    expect(onFire.mock.calls).toEqual([['a']]);
  });

  it('reestablishes the cycle with updated recipe', async () => {
    const onFire = vi.fn();
    const scheduler = start(onFire);
    scheduler.sync([{ key: 'a', cron: '0 9 * * *' }]);
    scheduler.sync([{ key: 'a', cron: '30 9 * * *' }]);

    await advanceTo(at(14, 9, 29, 59));
    expect(onFire).not.toHaveBeenCalled();

    await advanceTo(at(14, 9, 30));
    expect(onFire.mock.calls).toEqual([['a']]);
  });

  it('keeps unchanged cycles intact without retriggering', async () => {
    const onFire = vi.fn();
    const scheduler = start(onFire);
    scheduler.sync([
      { key: 'a', cron: '0 9 * * *' },
      { key: 'b', cron: '0 10 * * *' },
    ]);
    const [a, b] = created;

    scheduler.sync([
      { key: 'a', cron: '0 9 * * *' },
      { key: 'b', cron: '30 10 * * *' },
    ]);

    expect(created).toHaveLength(3);
    expect(a?.isStopped()).toBe(false);
    expect(b?.isStopped()).toBe(true);
    await advanceTo(at(14, 9));
    expect(onFire.mock.calls).toEqual([['a']]);
  });

  it('skips invalid recipes without throwing and continues with others', async () => {
    const onFire = vi.fn();
    const scheduler = start(onFire);

    expect(() =>
      scheduler.sync([
        { key: 'bad', cron: 'Every morning' },
        { key: 'once', cron: '2026-12-14T09:00:00' },
        { key: 'good', cron: '0 9 * * *' },
      ]),
    ).not.toThrow();

    await advanceTo(at(14, 9));
    expect(onFire.mock.calls).toEqual([['good']]);
  });

  it('unsets the cycle when recipe is incorrectly updated', async () => {
    const onFire = vi.fn();
    const scheduler = start(onFire);
    scheduler.sync([{ key: 'a', cron: '0 9 * * *' }]);
    scheduler.sync([{ key: 'a', cron: '0 9 * *' }]);

    await advanceTo(at(15, 9));
    expect(onFire).not.toHaveBeenCalled();
  });

  it('stops all cycles', async () => {
    const onFire = vi.fn();
    const scheduler = start(onFire);
    scheduler.sync([
      { key: 'a', cron: '0 9 * * *' },
      { key: 'b', cron: '*/5 * * * *' },
    ]);
    scheduler.stop();

    await advanceTo(at(15, 9));
    expect(onFire).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('keeps calling other cycles and the next cycle after onFire is thrown', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
    const fired: string[] = [];
    start((key) => {
      fired.push(key);
      if (key === 'a') throw new Error('could not create a task');
    }).sync([
      { key: 'a', cron: '0 9 * * *' },
      { key: 'b', cron: '0 9 * * *' },
    ]);

    await advanceTo(at(14, 9));
    await advanceTo(at(15, 9));

    expect(fired.toSorted()).toEqual(['a', 'a', 'b', 'b']);
    expect(logged).toHaveBeenCalledTimes(2);
    expect(logged).toHaveBeenCalledWith(
      expect.stringContaining('"a"'),
      expect.objectContaining({ message: 'could not create a task' }),
    );
  });

  it('keeps calling the next cycle even if the onFire promise is rejected', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
    const onFire = vi.fn(() => Promise.reject(new Error('Rejected by engine')));
    start(onFire).sync([{ key: 'a', cron: '0 9 * * *' }]);

    await advanceTo(at(14, 9));
    await advanceTo(at(15, 9));

    expect(onFire).toHaveBeenCalledTimes(2);
    expect(logged).toHaveBeenCalledTimes(2);
  });

  it('does not hold the process with only a paused timer', () => {
    vi.useRealTimers();
    const refTimers = () =>
      process.getActiveResourcesInfo().filter((type) => type === 'Timeout')
        .length;
    const before = refTimers();

    start(() => {}).sync([{ key: 'a', cron: '* * * * *' }]);

    expect(created[0]?.isRunning()).toBe(true);
    expect(refTimers()).toBe(before);
  });

  it('reestablishes the cycle after stop with sync', async () => {
    const onFire = vi.fn();
    const scheduler = start(onFire);
    scheduler.sync([{ key: 'a', cron: '0 9 * * *' }]);
    scheduler.stop();
    scheduler.sync([{ key: 'a', cron: '0 9 * * *' }]);

    await advanceTo(at(14, 9));
    expect(onFire.mock.calls).toEqual([['a']]);
  });
});
