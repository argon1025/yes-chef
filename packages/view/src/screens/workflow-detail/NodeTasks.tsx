import type { TaskRecord } from '@yes-chef/core/api';
import { useT } from '../../i18n';
import { Link } from '../../router';
import { TaskStateIcon, type TaskListProps } from '../../tasks';
import { stateCaption, stateDetail, stateLabel, stateTone } from '../../status';
import './node-tasks.css';

interface NodeTasksProps extends Pick<TaskListProps, 'linkTo'> {
  name: string;
  tasks: readonly TaskRecord[];
}

/** The full list is displayed below the task board, with nodes highlighting priority-high entries. */
const VISIBLE = 10;

export function NodeTasks({ name, tasks, linkTo }: NodeTasksProps) {
  const t = useT();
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
      {tasks.slice(0, VISIBLE).map((task) => {
        const status = stateLabel(t, task);
        return (
          <li key={task.id}>
            <Link
              className="wd-task"
              to={linkTo(task)}
              data-tone={stateTone(task)}
              aria-label={t('nav.taskRow', { title: task.title, status })}
              aria-haspopup="dialog"
              title={[task.title, status, stateDetail(t, task)].filter(Boolean).join('\n')}
            >
              <TaskStateIcon task={task} animate />
              <span className="wd-task-title truncate">{task.title}</span>
              <span className="wd-task-state truncate">{stateCaption(t, task)}</span>
            </Link>
          </li>
        );
      })}
    </ul>
  );
}
