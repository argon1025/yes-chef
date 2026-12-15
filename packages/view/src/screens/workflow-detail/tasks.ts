/** Open tasks displayed per node in workflow details. */
import type { TaskRecord } from '@yes-chef/core/api';
import { byRecent, isFinished } from '../../tasks/model';

/** First confirm user response and reason for termination, then list running and pending tasks. */
function priority(task: TaskRecord) {
  if (task.status === 'action-required') return 0;
  if (task.status === 'stopped') return 1;
  if (task.status === 'running') return 2;
  return 3;
}

/** Even if the current node is missing or deleted from definition, the task remains in the bottom task panel. */
export function groupByNode(tasks: readonly TaskRecord[]) {
  const groups = new Map<string, TaskRecord[]>();
  for (const task of tasks) {
    const node = task.current?.node;
    if (node === undefined || isFinished(task)) continue;
    const list = groups.get(node);
    if (list) list.push(task);
    else groups.set(node, [task]);
  }
  for (const list of groups.values()) {
    list.sort((a, b) => priority(a) - priority(b) || byRecent(a, b));
  }
  return groups;
}
