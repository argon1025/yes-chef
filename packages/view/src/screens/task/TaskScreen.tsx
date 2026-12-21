import { useTask, useWorkflow } from '../../api';
import { useT } from '../../i18n';
import { Link, navigate, type TaskList } from '../../router';
import { stateCaption, stateTone } from '../../status';
import { Badge, DetailPage, QueryStatus } from '../../ui';
import { TaskView } from './TaskView';

interface TaskScreenProps {
  taskId: string;
  workflowId: string;
  list: TaskList;
}

export function TaskScreen({ taskId, workflowId, list }: TaskScreenProps) {
  const t = useT();
  const detail = useTask(taskId);
  const workflow = useWorkflow(workflowId);
  const task = detail.isSuccess ? detail.data.task : undefined;
  const name = workflow.data?.definition.name.trim() || workflowId;
  const parent = { name: 'workflow-tasks', id: workflowId, list } as const;
  const page = {
    title: task?.title ?? t('task.info'),
    parents: [
      <Link key="workflow" className="w-focus" to={{ name: 'workflow', id: workflowId }} title={name}>
        {name}
      </Link>,
      <Link key="list" className="w-focus" to={parent}>
        {t(list === 'tasks' ? 'tasks.activeList' : 'tasks.historyList')}
      </Link>,
    ],
    sidebarLabel: task ? t('task.info') : undefined,
    collapsedActions: task && <Badge tone={stateTone(task)}>{stateCaption(t, task)}</Badge>,
    onBack: () => navigate(parent),
  };
  return detail.isSuccess ? (
    <TaskView detail={detail.data} definition={workflow.data?.definition} page={page} />
  ) : (
    <DetailPage {...page}>{() => <QueryStatus query={detail} />}</DetailPage>
  );
}
