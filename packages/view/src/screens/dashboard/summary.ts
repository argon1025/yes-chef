/** Figures for the summary tiles of the dashboard. */
import type { TaskRecord } from '@yes-chef/core/api';
import { isFinished, isActive, isSameDay, needsAttention } from '../../tasks/model';

export interface DashboardSummary {
  /**
   * Number of tasks currently in progress (waiting to run, running, waiting for external response). This matches
   * the count in the sidebar under "Dashboard".
   */
  active: number;
  /** Number of tasks requiring user confirmation (waiting for user response, paused). */
  attention: number;
  /** Number of completed tasks today (based on this computer's date). */
  finishedToday: number;
  /**
   * Total cost of tasks that changed today (in US dollars). If no cost is provided for any of these tasks, return
   * null.
   */
  costToday: number | null;
}

/**
 * Summarizes each task. "Today" refers to the same day as `now`, and the date is based on `timeZone` (otherwise
 * uses the computer's timezone). The completion and cost dates are based on when the task last updated
 * (`updatedAt`).
 */
export function summarizeDashboard(tasks: readonly TaskRecord[], now: number, timeZone?: string): DashboardSummary {
  const summary: DashboardSummary = { active: 0, attention: 0, finishedToday: 0, costToday: null };
  for (const task of tasks) {
    if (isActive(task)) summary.active += 1;
    else if (needsAttention(task)) summary.attention += 1;
    if (!isSameDay(task.updatedAt, now, timeZone)) continue;
    if (isFinished(task)) summary.finishedToday += 1;
    if (task.costUsd !== undefined) {
      summary.costToday = (summary.costToday ?? 0) + task.costUsd;
    }
  }
  return summary;
}
