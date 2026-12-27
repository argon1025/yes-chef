import type { WorkflowDetail } from '@yes-chef/core/api';
import { useMemo, useState, type ReactNode, type ComponentProps } from 'react';
import { ApiRequestError, useTasks, useWorkflow } from '../../api';
import { locateIssues, marksOf } from '../../workflow';
import { useCatalog } from '../../plugins/catalog';
import { WorkflowGraph } from '../../graph';
import { errorText, useT } from '../../i18n';
import { Link, navigate, type TaskList } from '../../router';
import { useWorkflowTriggers } from './TriggerControl';
import { WorkflowPanel } from './WorkflowPanel';
import { WorkflowTaskList } from './WorkflowTaskList';
import './workflow-detail.css';
import { Button, EmptyState, Screen, QueryStatus, Icons } from '../../ui';
import { IssueNotice, UnreadableWorkflow } from './IssueNotice';
import { NodeTasks } from './NodeTasks';
import { groupWorkflowTasks } from './tasks';

interface WorkflowDetailScreenProps {
  id: string;
  list?: TaskList;
  node?: string;
  task?: string;
  renderTask(taskId: string, definition: WorkflowDetail['definition'] | undefined, onClose: () => void): ReactNode;
}

export function WorkflowDetailScreen({ id, ...selection }: WorkflowDetailScreenProps) {
  const t = useT();
  const workflow = useWorkflow(id);
  const error = workflow.error instanceof ApiRequestError ? workflow.error : null;

  if (error?.code === 'NOT_FOUND') {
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
  if (workflow.isPending)
    return (
      <Screen title={id}>
        <QueryStatus query={workflow} />
      </Screen>
    );
  const invalid = error?.code === 'INVALID';
  // Existing tasks keep their own plans. A broken definition must not prevent pausing a running task.
  return (
    <Detail
      id={id}
      detail={invalid ? undefined : workflow.data}
      failure={invalid && <UnreadableWorkflow id={id} error={error} retry={() => void workflow.refetch()} />}
      unavailable={!invalid && <QueryStatus query={workflow} title={t('screen.detail.loadFailed')} />}
      {...selection}
    />
  );
}

function Detail({
  id,
  unavailable,
  failure,
  detail,
  list: requestedList,
  node: requestedNode,
  task: taskId,
  renderTask,
}: WorkflowDetailScreenProps & { detail?: WorkflowDetail; failure: ReactNode; unavailable: ReactNode }) {
  const t = useT();
  const definition = detail?.definition;
  const [fitPadding, setFitPadding] = useState<ComponentProps<typeof WorkflowGraph>['fitPadding']>();
  const { plugins } = useCatalog();
  const triggers = useWorkflowTriggers({ workflowId: id, definition, plugins, errors: detail?.errors });
  const tasks = useTasks({ workflow: id });
  const activity = useMemo(
    () => tasks.data && groupWorkflowTasks(tasks.data, detail?.revision),
    [tasks.data, detail?.revision],
  );
  const located = useMemo(
    () => (detail ? locateIssues(detail, detail.definition, plugins.inputSchema) : []),
    [detail, plugins],
  );
  const marks = useMemo(() => marksOf(located), [located]);
  // A notification may point to a task that has finished since it was sent.
  const target = taskId && tasks.data?.find((task) => task.id === taskId);
  const list = target ? (target.status === 'finished' ? 'history' : 'tasks') : requestedList;
  const node = list === 'tasks' ? requestedNode : undefined;
  const tab = list ?? 'tasks';
  const back = { name: 'workflow-tasks', id, list: tab, node } as const;
  const closeTask = () => navigate(back);
  const content = taskId ? renderTask(taskId, definition, closeTask) : !definition && unavailable;

  return (
    <section className="wd-layout" data-workflow-detail>
      <WorkflowPanel
        id={id}
        definition={definition}
        triggerControl={triggers.control}
        onInset={setFitPadding}
        list={list}
        node={node}
        task={taskId}
        activity={activity}
        onCloseTask={closeTask}
      >
        {activity && !tasks.isError ? (
          <WorkflowTaskList
            key={tab + '/' + (node ?? '')}
            to={back}
            activity={activity}
            nodes={definition?.nodes}
            current={taskId}
          />
        ) : (
          <QueryStatus query={tasks} />
        )}
      </WorkflowPanel>
      {(detail || failure) && (
        <div className="wd-graph-view" inert={!!taskId} aria-hidden={!!taskId}>
          <div className="wd-notices">
            {detail ? <IssueNotice detail={detail} located={located} plugins={plugins} /> : failure}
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
          </div>
          {definition && (
            <div className="wd-canvas">
              <WorkflowGraph
                catalog={plugins}
                definition={definition}
                marks={marks}
                renderTrigger={triggers.renderTrigger}
                fitPadding={fitPadding}
                renderBelow={({ id: node, name }) => {
                  const here = activity?.byNode.get(node);
                  return here ? <NodeTasks name={name} tasks={here} workflow={id} node={node} /> : null;
                }}
              />
            </div>
          )}
        </div>
      )}
      {triggers.dialog}
      {content && <div className="wd-main">{content}</div>}
    </section>
  );
}
