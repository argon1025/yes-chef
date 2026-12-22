import { usageReport, usageWindow } from '../adapter.js';
import type { Env } from '../env.js';
import { probeClaude, type QueryFn } from './query.js';

export async function readUsage(query: QueryFn, env: Env, signal: AbortSignal) {
  const report = await probeClaude(
    query,
    env,
    (probe) => probe.usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET({ skipBehaviors: true }),
    'Claude Code did not return usage.',
    signal,
  );
  const limits = report.rate_limits;
  if (!report.rate_limits_available || !limits) return null;
  const weekly = 7 * 24 * 60;
  const read = (minutes: number, limit: typeof limits.five_hour, model?: string) =>
    usageWindow(minutes, limit?.utilization, Date.parse(limit?.resets_at ?? ''), model);
  // The CLI reports some model-specific weekly limits separately from the account-wide windows.
  const models = new Map<string, typeof limits.five_hour>([
    ['Opus', limits.seven_day_opus],
    ['Sonnet', limits.seven_day_sonnet],
  ]);
  for (const limit of limits.model_scoped ?? []) {
    if (limit.display_name?.trim()) models.set(limit.display_name.trim(), limit);
  }
  return usageReport(report.subscription_type, [
    read(5 * 60, limits.five_hour),
    read(weekly, limits.seven_day),
    ...Array.from(models, ([name, limit]) => read(weekly, limit, name)),
  ]);
}
