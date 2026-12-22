import type { TaskRecord, WorkflowSummary } from '@yes-chef/core/api';
import type { Translate } from '../../i18n';
import { byRecent, needsAttention, isFinished } from '../../tasks/model';
import { workflowTitle } from '../../workflow';

export const pageSize = { requests: 4, active: 4, workflows: 8, results: 6 };

type Workflow = Pick<WorkflowSummary, 'id' | 'name' | 'icon'>;
export type Entry = { task: TaskRecord; workflow: Workflow };
export type WorkflowResults = { workflow: Workflow; results: Entry[] };

export const outcomes = ['done', 'failed', 'closed'] as const;

export function resultName(t: Translate, reason: TaskRecord['reason']) {
  if (reason === 'done') return t('screen.dashboard.success');
  return reason ? t(`reason.${reason}`) : t('status.finished');
}

function priority({ task }: Entry) {
  if (task.status === 'running') return 0;
  if (task.status === 'queued') return 1;
  return 2;
}

export function dashboardActivity(workflows: WorkflowSummary[], tasks: TaskRecord[]) {
  const summaries = new Map<string, WorkflowResults>();
  for (const flow of workflows) {
    summaries.set(flow.id, { workflow: { id: flow.id, name: workflowTitle(flow), icon: flow.icon }, results: [] });
  }
  const requests: Entry[] = [];
  const active: Entry[] = [];
  const history: Entry[] = [];
  for (const task of tasks) {
    const group = summaries.get(task.workflow);
    const workflow = group?.workflow ?? { id: task.workflow, name: task.workflow };
    const entry = { task, workflow };
    if (isFinished(task)) history.push(entry);
    else if (needsAttention(task)) requests.push(entry);
    else active.push(entry);
  }
  requests.sort((a, b) => byRecent(b.task, a.task));
  active.sort((a, b) => priority(a) - priority(b) || a.task.createdAt.localeCompare(b.task.createdAt));
  history.sort((a, b) => byRecent(a.task, b.task));
  for (const entry of history) summaries.get(entry.task.workflow)?.results.push(entry);
  const groups = Array.from(summaries.values());
  const options = groups.filter((group) => group.results.length > 0);
  return { requests, active, history, groups, options };
}

// Only identical input prompts can share a row. Approvals must remain individually identifiable.
export function groupQuestions(entries: Entry[]) {
  const groups = Map.groupBy(entries, ({ task }) => {
    const request = task.current?.composition;
    return task.reason === 'question' && request?.question
      ? JSON.stringify([task.workflow, task.current?.node, request.question, request.schema, request.draft])
      : task.id;
  });
  return Array.from(groups.values())
    .flatMap((group) => (group.length > pageSize.requests ? [group] : group.map((entry) => [entry])))
    .sort((a, b) => byRecent(b[0]!.task, a[0]!.task));
}
