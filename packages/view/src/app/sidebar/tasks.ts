/**
 * Items visible in the sidebar from both task and workflow lists. Expressed as pure functions to allow testing
 * without UI.
 */
import type { TaskRecord, WorkflowSummary } from '@yes-chef/core/api';
import { byRecent, isActive, isFinished } from '../../tasks/model';
import { workflowTitle, sortWorkflows } from '../../workflow';

/** Reserve space for active tasks even when several requests need attention. */
export const VISIBLE_PER_GROUP = 3;

/** Number of tasks visible in the search results. The rest are simply indicated by a count. */
export const SEARCH_TASK_LIMIT = 20;

export type WorkflowTasks = { active: TaskRecord[]; attention: TaskRecord[] };
export type TaskSummary = Map<string, WorkflowTasks>;

export function summarizeTasks(tasks: readonly TaskRecord[]): TaskSummary {
  const byWorkflow = new Map<string, WorkflowTasks>();
  for (const task of tasks) {
    if (isFinished(task)) continue;
    const group: WorkflowTasks = byWorkflow.get(task.workflow) ?? { active: [], attention: [] };
    if (isActive(task)) group.active.push(task);
    else group.attention.push(task);
    byWorkflow.set(task.workflow, group);
  }
  for (const { attention, active } of byWorkflow.values()) {
    attention.sort(byRecent);
    active.sort((a, b) => Number(a.status === 'queued') - Number(b.status === 'queued') || byRecent(a, b));
  }
  return byWorkflow;
}

/** Search term to look for. case-insensitive and whitespace-normalized. If empty, no search is performed. */
export function searchTerm(query: string): string {
  return query.trim().toLocaleLowerCase();
}

const includes = (text: string, term: string) => text.toLocaleLowerCase().includes(term);

/** Workflows whose names contain the search term, ordered according to the sidebar order. */
export function searchWorkflows(workflows: readonly WorkflowSummary[], term: string): WorkflowSummary[] {
  return sortWorkflows(workflows.filter((item) => includes(workflowTitle(item), term)));
}

/** Tasks whose titles contain the search term, including completed tasks, ordered by most recent update. */
export function searchTasks(tasks: readonly TaskRecord[], term: string): TaskRecord[] {
  return tasks.filter(({ title }) => includes(title, term)).sort(byRecent);
}
