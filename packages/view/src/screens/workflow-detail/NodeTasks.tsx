import type { TaskRecord } from '@yes-chef/core/api';
import { useT } from '../../i18n';
import { Link, taskRoute } from '../../router';
import { TaskStateIcon } from '../../tasks';
import { stateCaption, stateDetail, stateLabel, stateTone } from '../../status';
import './node-tasks.css';

interface NodeTasksProps {
  name: string;
  workflow: string;
  node: string;
  tasks: readonly TaskRecord[];
}

// Keep the graph readable even when one node has many tasks.
const VISIBLE = 3;

export function NodeTasks({ name, tasks, workflow, node }: NodeTasksProps) {
  const t = useT();
  const visible = tasks.slice(0, VISIBLE);
  const running = tasks.find((task) => task.status === 'running');
  if (running && !visible.includes(running)) visible[visible.length - 1] = running;
  // The border color of tasks in sorted order is set based on user response pending, error, or running status.
  const signal = tasks.find(
    (task) => task.status === 'action-required' || stateTone(task) === 'red' || task.status === 'running',
  );
  return (
    <ul
      className="wd-activity"
      data-signal={signal && stateTone(signal)}
      aria-label={t('screen.detail.nodeTasks', { name })}
    >
      {visible.map((task) => {
        const status = stateLabel(t, task);
        return (
          <li key={task.id}>
            <Link
              className="wd-task"
              to={taskRoute(task)}
              data-tone={stateTone(task)}
              aria-label={t('nav.taskRow', { title: task.title, status })}
              title={[task.title, status, stateDetail(t, task)].filter(Boolean).join('\n')}
            >
              <TaskStateIcon task={task} />
              <span className="wd-task-title truncate">{task.title}</span>
              <span className="wd-task-state truncate">{stateCaption(t, task)}</span>
            </Link>
          </li>
        );
      })}
      {tasks.length > VISIBLE && (
        <li>
          <Link className="wd-show-all" to={{ name: 'workflow-tasks', id: workflow, list: 'tasks', node }}>
            {t('screen.detail.moreOpen', { count: tasks.length - VISIBLE })}
          </Link>
        </li>
      )}
    </ul>
  );
}
