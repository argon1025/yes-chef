import type { NodeDefinition, TaskRecord, WorkflowDetail } from '@yes-chef/core/api';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ApiRequestError, useTasks, useWorkflow } from '../../api';
import { nodeName, locateIssues, marksOf } from '../../workflow';
import { useCatalog } from '../../plugins/catalog';
import { WorkflowGraph } from '../../graph';
import { errorText, useT } from '../../i18n';
import { Link, type Route } from '../../router';
import { TaskBoard } from '../../tasks';
import { WorkflowIcon } from '../../workflow/WorkflowIcon';
import { Button, EmptyState, ErrorState, IconButton, Screen, QueryStatus, Icons } from '../../ui';
import { IssueNotice } from './IssueNotice';
import { NodeTasks } from './NodeTasks';
import { groupByNode } from './tasks';
import { TriggerControl } from './TriggerControl';

interface WorkflowDetailScreenProps {
  id: string;
}

/**
 * Workflow details. Displays a graph with tasks per node above, an open task card on the bottom-left, and a task
 * history on the bottom-right. Triggers are invoked from the title bar. Clicking a task navigates to
 * `{ name: 'workflow', id, task }` to open the task conversation. Since the conversation view (`app/RouteView.tsx`)
 * is rendered on top of this screen, this screen does not block navigation to a task that isn't in the list.
 */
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
  // File error messages provide specific engine-level causes, independent of language.
  return (
    <Screen title={id}>
      {unreadable ? (
        <ErrorState
          error={workflow.error}
          title={t('screen.detail.unreadable')}
          message={workflow.error?.message}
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
  const [expanded, setExpanded] = useState(false);
  const canvas = useRef<HTMLDivElement>(null);
  const groups = useMemo(() => groupByNode(tasks.data ?? []), [tasks.data]);
  const located = useMemo(() => locateIssues(detail, definition), [detail, definition]);
  const marks = useMemo(() => marksOf(located), [located]);
  const linkTo = useCallback((task: TaskRecord): Route => ({ name: 'workflow', id, task: task.id }), [id]);
  const renderBelow = useCallback(
    (node: NodeDefinition) => {
      const here = groups.get(node.id);
      return here ? <NodeTasks name={nodeName(node)} tasks={here} linkTo={linkTo} /> : null;
    },
    [groups, linkTo],
  );

  // Focus may remain on the canvas or body. Escape keys from modals and sidebars are not intercepted.
  useEffect(() => {
    if (!expanded) return;
    const restore = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return;
      if (event.target !== document.body && !canvas.current?.contains(event.target as Node)) return;
      if (document.querySelector('[aria-modal="true"]')) return;
      setExpanded(false);
    };
    document.addEventListener('keydown', restore, true);
    return () => document.removeEventListener('keydown', restore, true);
  }, [expanded]);

  return (
    <Screen
      expanded={expanded}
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
        <div className="wd-canvas" ref={canvas}>
          {/*
           * The view is only adjusted when reaching the first task list or when switching to a zoomed view.
           * Afterward, task movement or status changes preserve the user's current position and zoom level.
           */}
          <WorkflowGraph
            catalog={catalog.plugins}
            key={`${expanded}:${tasks.data !== undefined}`}
            definition={definition}
            marks={marks}
            renderBelow={renderBelow}
          />
          <IconButton
            label={t(expanded ? 'screen.detail.restoreGraph' : 'screen.detail.expandGraph')}
            className="wd-expand"
            aria-pressed={expanded}
            onClick={() => setExpanded(!expanded)}
          >
            {expanded ? <Icons.Shrink /> : <Icons.Expand />}
          </IconButton>
        </div>
        {tasks.data || tasks.isPending ? (
          // The lower section is set to 40% of the screen height (220–420px), with each card group and task
          // history scrolling independently within their own area.
          <TaskBoard
            tasks={tasks.data}
            linkTo={linkTo}
            className={expanded ? 'hidden' : 'h-[clamp(220px,40vh,420px)] shrink-0 border-t border-w-line'}
          />
        ) : null}
      </div>
    </Screen>
  );
}
