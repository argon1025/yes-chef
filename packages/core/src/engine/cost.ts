import type { ChatRecord, CurrentRun, RunRecord, TaskRecord } from '../records.js';

export function roundUsd(value: number): number {
  return Math.round(value * 1e6) / 1e6;
}

export function baseSessionCost(current: CurrentRun, runs: readonly RunRecord[], resumed: string | undefined): number {
  if (current.sessionCostUsd !== undefined) return current.sessionCostUsd;
  if (resumed === undefined) return 0;
  return runs.findLast((run) => run.session === resumed && run.sessionCostUsd !== undefined)?.sessionCostUsd ?? 0;
}

// If the cumulative amount decreases, the session counter is treated as having been reset.
export function turnCost(total: number, base: number): number {
  return roundUsd(total >= base ? total - base : total);
}

// The SDK provides the session cumulative amount. When resuming a session in a new node, the cost from the
// previous node is subtracted.
export function chargeTurn(
  task: TaskRecord,
  runs: readonly RunRecord[],
  total: number | undefined,
  resumed: string | undefined,
) {
  if (!task.current) return;
  const cost = chargeSession(task.current, total, baseSessionCost(task.current, runs, resumed));
  if (cost !== undefined) task.costUsd = roundUsd((task.costUsd ?? 0) + cost);
  return cost;
}

export function chargeSession(
  record: Pick<ChatRecord, 'sessionCostUsd' | 'costUsd'>,
  total: number | undefined,
  base = record.sessionCostUsd ?? 0,
) {
  if (total === undefined || !Number.isFinite(total) || total <= 0) return;
  const cost = turnCost(total, base);
  record.sessionCostUsd = total;
  record.costUsd = roundUsd((record.costUsd ?? 0) + cost);
  return cost;
}
