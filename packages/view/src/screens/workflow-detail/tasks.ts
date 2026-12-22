import type { TaskRecord } from '@yes-chef/core/api';
import { byRecent, isFinished } from '../../tasks/model';
import { START_BLOCK_ID } from '../../workflow';

const priority = { 'action-required': 0, stopped: 1, running: 2, queued: 3, finished: 4 };

export interface WorkflowActivity {
  open: TaskRecord[];
  finished: TaskRecord[];
  byNode: Map<string, TaskRecord[]>;
}

/** The graph and both lists use the same order, counts and assignment to nodes. */
export function groupWorkflowTasks(tasks: readonly TaskRecord[]): WorkflowActivity {
  const { open = [], finished = [] } = Object.groupBy(tasks, (task) => (isFinished(task) ? 'finished' : 'open'));
  open.sort((a, b) => priority[a.status] - priority[b.status] || byRecent(a, b));
  finished.sort(byRecent);
  const byNode = Map.groupBy(
    open.filter((task) => task.current || task.status === 'queued'),
    (task) => task.current?.node ?? START_BLOCK_ID,
  );
  return { open, finished, byNode };
}
