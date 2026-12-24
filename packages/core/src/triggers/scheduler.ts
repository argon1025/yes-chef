import { errorMessage } from '../errors.js';
import { Cron, CronPattern } from 'croner';
import type { CreateCronScheduler } from './types.js';

/**
 * Parse the cron expression using croner. Return null if parseable, otherwise return the reason. Note that `Cron`
 * can also accept ISO date strings in a single execution, so we verify only the schedule using `CronPattern`
 * here.
 */
export function checkCron(expression: string): string | null {
  try {
    new CronPattern(expression);
    return null;
  } catch (error) {
    return `Could not parse the cron expression: ${errorMessage(error)}`;
  }
}

/** Use the same local calendar as the live jobs, without starting another timer. */
export function cronCalendar(expression: string) {
  return checkCron(expression) === null ? new Cron(expression, { paused: true }) : null;
}

export const createCronScheduler: CreateCronScheduler = (onFire) => {
  const jobs = new Map<string, { cron: string; job: Cron }>();

  return {
    calendar: cronCalendar,
    sync(entries) {
      // Invalid expressions are detected during validation via checkCron, so we skip throwing an error here.
      const wanted = new Map(
        entries.filter((entry) => checkCron(entry.cron) === null).map((entry) => [entry.key, entry.cron]),
      );

      for (const [key, { cron, job }] of jobs) {
        if (wanted.get(key) !== cron) {
          job.stop();
          jobs.delete(key);
        }
      }
      // The original schedule is preserved and not recreated, so it won't affect the next execution time.
      for (const [key, cron] of wanted) {
        if (jobs.has(key)) continue;
        const job = new Cron(
          cron,
          {
            // Periodic tasks do not prevent process termination. On execution failure, it is logged and the task
            // will retry in the next schedule.
            unref: true,
            catch: (error) => console.error(`onFire failed for Cron job "${key}".`, error),
          },
          () => onFire(key),
        );
        jobs.set(key, { cron, job });
      }
    },

    stop() {
      for (const { job } of jobs.values()) job.stop();
      jobs.clear();
    },
  };
};
