import type { TriggerDefinition, WorkflowDefinition } from '@yes-chef/workflow';
import { CoreError, diagnostic, errorMessage, type Diagnostic } from '../errors.js';
import type { CronResult, StoredCron } from '../records.js';
import type { CronStore } from '../store/types.js';
import type { CronScheduler } from '../triggers/types.js';
import type { CronStatus } from './contracts.js';
import { nextEligible, pausedAt, previewPeriod } from './cron-period.js';
import { triggerKey, workflowLock, type WorkflowExecution } from './runtime.js';
import type { TriggerApi } from './types.js';

const RECENT_LIMIT = 18;

export interface ScheduledRun {
  scheduledAt: string;
  finish(result: CronResult): Promise<void>;
}

type PrepareList = (
  workflow: string,
  definition: WorkflowDefinition,
  trigger: TriggerDefinition,
  run: ScheduledRun,
) => (() => Promise<void>) | undefined;

export function cronFailure(error: unknown, created = 0, failed = 1): CronResult {
  const cause = error instanceof CoreError ? error.diagnostic : diagnostic('CRON_FAILED', errorMessage(error));
  return { kind: 'failed', created, failed, error: cause };
}

// Keep only the first diagnostic for a cycle. Large nested validation results do not belong in the stream.
function summary(error: Diagnostic): Diagnostic {
  if (JSON.stringify(error).length <= 1600) return error;
  return diagnostic('CRON_FAILED', error.message.slice(0, 500));
}

function append(state: StoredCron, scheduledAt: string, result: CronResult): StoredCron {
  const entry = result.kind === 'failed' ? { ...result, error: summary(result.error) } : result;
  const recent = [...state.recent, { scheduledAt, result: entry }];
  // A slow fetch can complete after later appointments have already been skipped.
  recent.sort((a, b) => a.scheduledAt.localeCompare(b.scheduledAt));
  return {
    pause: state.pause,
    lastRunAt: result.kind === 'skipped' ? state.lastRunAt : scheduledAt,
    recent: recent.slice(-RECENT_LIMIT),
  };
}

export function createCronRuntime(
  ctx: WorkflowExecution,
  store: CronStore,
  scheduler: CronScheduler,
  prepare: PrepareList,
  create: (workflow: string, trigger: string) => Promise<unknown>,
) {
  const active = new Map<string, ScheduledRun>();

  function status(workflow: string, trigger: TriggerDefinition, stored: StoredCron): CronStatus {
    const now = ctx.now();
    const pause = stored.pause?.endAt && stored.pause.endAt <= now ? null : stored.pause;
    const runningAt = active.get(triggerKey(workflow, trigger.id))?.scheduledAt ?? null;
    const nextRunAt = nextEligible(scheduler.calendar(trigger.cron ?? ''), now, pause);
    return { ...stored, trigger: trigger.id, runningAt, nextRunAt, pause };
  }

  function publish(workflow: string, trigger: TriggerDefinition, stored: StoredCron) {
    const update = status(workflow, trigger, stored);
    ctx.emit({ type: 'cron', workflow, status: update });
    return update;
  }

  async function save(workflow: string, trigger: TriggerDefinition, state: StoredCron) {
    await store.set(workflow, trigger.id, state);
    return publish(workflow, trigger, state);
  }

  async function target(workflow: string, id: string) {
    const definition = await ctx.requireDefinition(workflow);
    const trigger = definition.triggers.find((t) => t.id === id && t.on === 'cron');
    if (!trigger) throw new CoreError('NOT_FOUND', diagnostic('CRON_NOT_FOUND', 'The Cron trigger no longer exists.'));
    const calendar = scheduler.calendar(trigger.cron ?? '');
    if (!calendar)
      throw new CoreError('INVALID', diagnostic('CRON_INVALID', 'Fix the Cron schedule before editing its pause.'));
    return { trigger, calendar, state: await store.get(workflow, id) };
  }

  const api: Pick<TriggerApi, 'getCron' | 'previewCron' | 'setCronPause'> = {
    getCron(workflow) {
      return ctx.lock(workflowLock(workflow), async () => {
        const { triggers } = await ctx.requireDefinition(workflow);
        return Promise.all(
          triggers
            .filter((t) => t.on === 'cron')
            .map(async (trigger) => status(workflow, trigger, await store.get(workflow, trigger.id))),
        );
      });
    },
    async previewCron(workflow, id, period) {
      const { calendar, state } = await target(workflow, id);
      return previewPeriod(calendar, ctx.now(), period, state.pause);
    },
    setCronPause(workflow, id, request) {
      return ctx.lock(workflowLock(workflow), async () => {
        const { trigger, calendar, state } = await target(workflow, id);
        if (!request.pause) return save(workflow, trigger, { ...state, pause: null });
        const plan = previewPeriod(calendar, ctx.now(), request.pause, state.pause);
        if (request.firstAt && request.firstAt !== plan.firstAt)
          throw new CoreError(
            'CONFLICT',
            diagnostic('CRON_CHANGED', 'The schedule changed. Check the updated period.'),
          );
        if (plan.count === 0)
          throw new CoreError('INVALID', diagnostic('CRON_EMPTY', 'There are no scheduled runs in this period.'));
        return save(workflow, trigger, { ...state, pause: plan.pause });
      });
    },
  };

  // The workflow lock orders the gate with pause updates. Once admitted, a run owns the entire cycle.
  async function fire(key: string) {
    const [workflow, id] = key.split('/');
    if (!workflow || !id) return;
    const scheduledAt = ctx.now();
    const start = await ctx.lock(workflowLock(workflow), async () => {
      const read = await ctx.readDefinition(workflow);
      if (!read.ok || ctx.signal.aborted) return;
      const trigger = read.definition.triggers.find((t) => t.id === id && t.on === 'cron');
      if (!trigger) return;
      const stored = await store.get(workflow, id);
      if (ctx.signal.aborted) return;
      const reason = pausedAt(stored.pause, scheduledAt) ? 'paused' : active.has(key) ? 'busy' : null;
      if (reason) {
        await save(workflow, trigger, append(stored, scheduledAt, { kind: 'skipped', reason }));
        return;
      }

      const run: ScheduledRun = {
        scheduledAt,
        finish(result) {
          return ctx.lock(workflowLock(workflow), async () => {
            if (active.get(key) !== run) return;
            active.delete(key);
            const current = await ctx.readDefinition(workflow);
            const latest = current.ok && current.definition.triggers.find((t) => t.id === id && t.on === 'cron');
            if (!latest) return;
            const state = await store.get(workflow, id);
            await save(workflow, latest, append(state, scheduledAt, result));
          });
        },
      };
      active.set(key, run);
      publish(workflow, trigger, stored);
      const fetch = trigger.from ? prepare(workflow, read.definition, trigger, run) : null;
      return async () => {
        try {
          if (trigger.from) {
            // List delivery settles the run after any resulting tasks have been created.
            if (fetch) await fetch();
            else await run.finish(cronFailure(new Error('Could not start the scheduled fetch.')));
            return;
          }
          await create(workflow, id);
        } catch (error) {
          ctx.log(`Cron job ${key} could not create a task.`, error);
          await run.finish(cronFailure(error));
          return;
        }
        await run.finish({ kind: 'completed', created: 1 });
      };
    });
    await start?.();
  }

  async function remove(workflow: string, id: string) {
    active.delete(triggerKey(workflow, id));
    await store.remove(workflow, id);
  }

  function forget(workflow: string) {
    for (const key of active.keys()) if (key.startsWith(workflow + '/')) active.delete(key);
  }

  return { api, fire, remove, forget };
}
