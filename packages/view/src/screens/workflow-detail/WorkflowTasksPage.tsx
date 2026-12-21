import { useMemo } from 'react';
import { useTasks, useWorkflow } from '../../api';
import { useT } from '../../i18n';
import { Link, navigate, type TaskList } from '../../router';
import { DetailPage, QueryStatus } from '../../ui';
import { nodeName, START_BLOCK_ID } from '../../workflow';
import { groupWorkflowTasks } from './tasks';
import { WorkflowInfo } from './WorkflowInfo';
import { WorkflowTaskLinks } from './WorkflowTaskLinks';
import { WorkflowTaskList } from './WorkflowTaskList';
import './workflow-tasks-page.css';

interface Props {
  id: string;
  list: TaskList;
  node?: string;
}

export function WorkflowTasksPage({ id, list, node }: Props) {
  const t = useT();
  const workflow = useWorkflow(id);
  const query = useTasks({ workflow: id });
  const definition = workflow.data?.definition;
  const name = definition?.name.trim() || id;
  const nodes = useMemo(() => new Map(definition?.nodes.map((item) => [item.id, item])), [definition]);
  const activity = useMemo(() => query.data && groupWorkflowTasks(query.data), [query.data]);
  const history = list === 'history';
  const filter = node ? nodes.get(node) : undefined;
  const filtered = node ? activity?.byNode.get(node) : undefined;
  const label =
    node &&
    (node === START_BLOCK_ID ? t('start.title') : filter ? nodeName(filter) : filtered?.[0]?.current?.nodeName || node);
  const ready = definition && activity;
  return (
    <DetailPage
      title={t(history ? 'tasks.historyList' : 'tasks.activeList')}
      parents={
        <Link className="w-focus" to={{ name: 'workflow', id }} title={name}>
          {name}
        </Link>
      }
      sidebarLabel={ready ? t('screen.detail.workflowInfo') : undefined}
      collapsedActions={ready && <WorkflowTaskLinks id={id} activity={activity} current={list} />}
      onBack={() => navigate(node ? { name: 'workflow-tasks', id, list: 'tasks' } : { name: 'workflow', id })}
    >
      {(closeNarrowSidebar) => {
        if (!definition) return <QueryStatus query={workflow} title={t('screen.detail.loadFailed')} />;
        if (!activity) return <QueryStatus query={query} />;
        const items = history ? activity.finished : node ? (filtered ?? []) : activity.open;
        return (
          <>
            <WorkflowInfo
              id={id}
              list={list}
              node={node}
              definition={definition}
              nodes={nodes}
              activity={activity}
              onNavigate={closeNarrowSidebar}
            />
            <div className="wt-page" data-list={list}>
              {query.isError ? (
                <QueryStatus query={query} />
              ) : (
                <WorkflowTaskList
                  key={list + '/' + (node ?? '')}
                  id={id}
                  items={items}
                  nodes={nodes}
                  history={history}
                  nodeTitle={label}
                />
              )}
            </div>
          </>
        );
      }}
    </DetailPage>
  );
}
