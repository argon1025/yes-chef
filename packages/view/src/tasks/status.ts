import type { TaskRecord, TaskStatus, TaskGroup } from '@yes-chef/core/api';

// Verifies alignment with classification in core/records via contract tests.
export const TASK_GROUP: Readonly<Record<TaskStatus, TaskGroup>> = {
  queued: 'active',
  running: 'active',
  waiting: 'active',
  'action-required': 'attention',
  stopped: 'attention',
  finished: 'finished',
};

export const isActive = (task: TaskRecord) => TASK_GROUP[task.status] === 'active';

export const needsAttention = (task: TaskRecord) => TASK_GROUP[task.status] === 'attention';

export const isFinished = (task: TaskRecord) => TASK_GROUP[task.status] === 'finished';

export const byRecent = (a: TaskRecord, b: TaskRecord) =>
  Date.parse(b.updatedAt) - Date.parse(a.updatedAt) || a.id.localeCompare(b.id);

const attentionFirst = (a: TaskRecord, b: TaskRecord) =>
  Number(needsAttention(b)) - Number(needsAttention(a)) || byRecent(a, b);

interface SplitTasks {
  open: TaskRecord[];
  finished: TaskRecord[];
}

export function splitTasks(tasks: readonly TaskRecord[]): SplitTasks {
  const open: TaskRecord[] = [];
  const finished: TaskRecord[] = [];
  for (const task of tasks) (isFinished(task) ? finished : open).push(task);
  return { open: open.sort(attentionFirst), finished: finished.sort(byRecent) };
}
