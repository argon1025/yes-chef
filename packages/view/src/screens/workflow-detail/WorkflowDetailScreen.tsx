import type { WorkflowDetail } from '@yes-chef/core/api';
import { useMemo } from 'react';
import { ApiRequestError, useTasks, useWorkflow } from '../../api';
import { locateIssues, marksOf } from '../../workflow';
import { useCatalog } from '../../plugins/catalog';
import { WorkflowGraph } from '../../graph';
import { errorText, useT } from '../../i18n';
import { Link } from '../../router';
import { WorkflowTaskLinks } from './WorkflowTaskLinks';
import { WorkflowIcon } from '../../workflow/WorkflowIcon';
import { Button, EmptyState, ErrorState, Screen, QueryStatus, Icons } from '../../ui';
import { IssueNotice } from './IssueNotice';
import { NodeTasks } from './NodeTasks';
import { groupWorkflowTasks } from './tasks';
import { TriggerControl } from './TriggerControl';

interface WorkflowDetailScreenProps {
  id: string;
}

export function WorkflowDetailScreen({ id }: WorkflowDetailScreenProps) {
  const t = useT();
  const workflow = useWorkflow(id);
  const code = workflow.error instanceof ApiRequestError ? workflow.error.code : null;

  if (code === 'NOT_FOUND') {
    return (
      <Screen title={id}>
        <EmptyState
          title={t('screen.detail.notFound')}
          description={t('screen.detail.notFoundBody', { id })}
          action={
            <Link to={{ name: 'home' }} className="w-btn">
              {t('common.toHome')}
            </Link>
          }
        />
      </Screen>
    );
  }
  const unreadable = code === 'INVALID';
  if (!unreadable && workflow.data) return <Detail detail={workflow.data} />;
  return (
    <Screen title={id}>
      {unreadable ? (
        <ErrorState
          error={workflow.error}
          title={t('screen.detail.unreadable')}
          onRetry={() => void workflow.refetch()}
        />
      ) : (
        <QueryStatus query={workflow} title={t('screen.detail.loadFailed')} />
      )}
    </Screen>
  );
}

function Detail({ detail }: { detail: WorkflowDetail }) {
  const t = useT();
  const { id, definition } = detail;
  const catalog = useCatalog();
  const tasks = useTasks({ workflow: id });
  const activity = useMemo(() => tasks.data && groupWorkflowTasks(tasks.data), [tasks.data]);
  const located = useMemo(
    () => locateIssues(detail, definition, catalog.plugins.inputSchema),
    [detail, definition, catalog.plugins],
  );
  const marks = useMemo(() => marksOf(located), [located]);
  return (
    <Screen
      leading={<WorkflowIcon icon={definition.ui?.icon} size={26} />}
      title={
        // The title's name is the workflow name. The ID is visible in the address as well, displayed side by side
        // for reference.
        <>
          {definition.name.trim() || t('screen.detail.unnamed')}{' '}
          <span aria-hidden="true" className="w-mono ml-1 font-normal text-w-fg-3">
            {id}
          </span>
        </>
      }
      actions={
        <>
          {activity && <WorkflowTaskLinks id={id} activity={activity} />}
          <TriggerControl plugins={catalog.plugins} workflowId={id} definition={definition} />
          <Link to={{ name: 'workflow-edit', id }} className="w-btn">
            <Icons.Pencil size={14} />
            {t('action.edit')}
          </Link>
        </>
      }
    >
      {/*
       * If the window is very small, it maintains the graph's minimum height and scrolls the entire content
       * accordingly.
       */}
      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto">
        <IssueNotice detail={detail} located={located} />
        {tasks.isError ? (
          <div
            role="alert"
            data-tone="red"
            className="flex shrink-0 items-center gap-3 border-b border-w-line px-3 py-1.5 text-w-sm"
          >
            <Icons.TriangleAlert size={14} className="shrink-0 text-(--tone)" />
            <span className="min-w-0 flex-1">
              {t('screen.detail.tasksFailed', { error: errorText(t, tasks.error) })}
            </span>
            <Button onClick={() => void tasks.refetch()}>{t('common.retry')}</Button>
          </div>
        ) : null}
        <div className="wd-canvas">
          <WorkflowGraph
            catalog={catalog.plugins}
            key={String(tasks.data !== undefined)}
            definition={definition}
            marks={marks}
            renderBelow={({ id: node, name }) => {
              const here = activity?.byNode.get(node);
              return here ? <NodeTasks name={name} tasks={here} workflow={id} node={node} /> : null;
            }}
          />
        </div>
      </div>
    </Screen>
  );
}
