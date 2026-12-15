import type { TaskRecord, WorkflowSummary } from '@yes-chef/core/api';
import { useMemo, type ReactNode } from 'react';
import { useT } from '../../i18n';
import { WorkflowLink, TaskLink } from './Links';
import { Spinner } from '../../ui';
import { workflowNames } from '../../workflow';
import { SEARCH_TASK_LIMIT, searchTasks, searchWorkflows } from './tasks';

export function SearchResults({
  term,
  workflows,
  tasks,
  pending,
  currentWorkflow,
}: {
  term: string;
  workflows: readonly WorkflowSummary[];
  tasks: readonly TaskRecord[] | undefined;
  pending: boolean;
  currentWorkflow: string | undefined;
}) {
  const t = useT();
  const foundWorkflows = useMemo(() => searchWorkflows(workflows, term), [workflows, term]);
  const foundTasks = useMemo(() => (tasks ? searchTasks(tasks, term) : []), [tasks, term]);
  const names = useMemo(() => workflowNames(workflows), [workflows]);

  if (foundWorkflows.length === 0 && foundTasks.length === 0) {
    return pending ? (
      <Spinner className="px-2 py-2" />
    ) : (
      <p role="status" className="px-2 py-2 text-w-fg-3">
        {t('nav.noResults')}
      </p>
    );
  }

  function results<T extends { id: string }>(
    title: string,
    items: T[],
    link: (item: T) => ReactNode,
    limit = items.length,
  ) {
    if (!items.length) return null;
    const rest = items.length - limit;
    return (
      <div>
        <span className="w-side-caption">{title}</span>
        <ul aria-label={title} className="flex flex-col gap-px">
          {items.slice(0, limit).map((item) => (
            <li key={item.id}>{link(item)}</li>
          ))}
        </ul>
        {rest > 0 && <p className="px-2 pt-1 text-w-sm text-w-fg-3">{t('common.moreCount', { count: rest })}</p>}
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-2">
      {results(t('nav.workflows'), foundWorkflows, (workflow) => (
        <WorkflowLink workflow={workflow} current={workflow.id === currentWorkflow} />
      ))}
      {results(
        t('nav.tasks'),
        foundTasks,
        (task) => (
          <TaskLink task={task} workflow={names.get(task.workflow) ?? task.workflow} />
        ),
        SEARCH_TASK_LIMIT,
      )}
    </div>
  );
}
