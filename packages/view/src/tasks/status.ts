import type { TaskRecord, TaskStatus, TaskGroup } from '@yes-chef/core/api';

// Verifies alignment with classification in core/records via contract tests.
export const TASK_GROUP: Readonly<Record<TaskStatus, TaskGroup>> = {
  queued: 'active',
  running: 'active',
  'action-required': 'attention',
  stopped: 'attention',
  finished: 'finished',
};

export const isActive = (task: TaskRecord) => TASK_GROUP[task.status] === 'active';

export const isFinished = (task: TaskRecord) => TASK_GROUP[task.status] === 'finished';

export const byRecent = (a: TaskRecord, b: TaskRecord) =>
  Date.parse(b.updatedAt) - Date.parse(a.updatedAt) || a.id.localeCompare(b.id);
