import type { TaskRecord } from '@yes-chef/core/api';
import { byRecent, isFinished } from '../../tasks/model';
import { START_BLOCK_ID } from '../../workflow';

function priority(task: TaskRecord) {
  if (task.status === 'action-required') return 0;
  if (task.status === 'stopped') return 1;
  if (task.status === 'running') return 2;
  return 3;
}

export interface WorkflowActivity {
  open: TaskRecord[];
  finished: TaskRecord[];
  byNode: Map<string, TaskRecord[]>;
}

/** The graph and both lists use the same order, counts and assignment to nodes. */
export function groupWorkflowTasks(tasks: readonly TaskRecord[]): WorkflowActivity {
  const open: TaskRecord[] = [];
  const finished: TaskRecord[] = [];
  const byNode = new Map<string, TaskRecord[]>();
  for (const task of tasks) (isFinished(task) ? finished : open).push(task);
  open.sort((a, b) => priority(a) - priority(b) || byRecent(a, b));
  finished.sort(byRecent);
  for (const task of open) {
    const node = task.current?.node ?? (task.status === 'queued' ? START_BLOCK_ID : undefined);
    if (node === undefined) continue;
    const rows = byNode.get(node);
    if (rows) rows.push(task);
    else byNode.set(node, [task]);
  }
  return { open, finished, byNode };
}
