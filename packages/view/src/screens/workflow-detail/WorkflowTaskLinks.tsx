import type { TaskRecord } from '@yes-chef/core/api';
import { useT } from '../../i18n';
import { Link, type TaskList } from '../../router';
import { stateCaption, stateTone } from '../../status';
import { TaskStateIcon } from '../../tasks';
import { Icons } from '../../ui';
import type { WorkflowActivity } from './tasks';
import './node-tasks.css';

export function TaskCounts({ tasks }: { tasks: readonly TaskRecord[] }) {
  const t = useT();
  const counts = new Map<string, { task: TaskRecord; count: number }>();
  for (const task of tasks) {
    const label = stateCaption(t, task);
    const match = counts.get(label);
    if (match) match.count++;
    else counts.set(label, { task, count: 1 });
  }
  return (
    <span className="wd-counts">
      {[...counts].map(([caption, { task, count }]) => (
        <span
          key={caption}
          className="wd-status"
          data-tone={stateTone(task)}
          role="img"
          title={caption}
          aria-label={caption + ' ' + count}
        >
          <TaskStateIcon task={task} />
          <b>{count}</b>
        </span>
      ))}
    </span>
  );
}

interface WorkflowTaskLinksProps {
  id: string;
  activity: WorkflowActivity;
  current?: TaskList;
}

export function WorkflowTaskLinks({ id, activity: { open, finished }, current }: WorkflowTaskLinksProps) {
  const t = useT();
  return (
    <div className="wd-summary">
      {current !== 'tasks' && (
        <Link className="wd-page-link" to={{ name: 'workflow-tasks', id, list: 'tasks' }}>
          <span className="wd-page-label">{t('tasks.activeList')}</span>
          {open.length ? <TaskCounts tasks={open} /> : <span className="wd-count">0</span>}
        </Link>
      )}
      {current !== 'history' && (
        <Link className="wd-page-link" to={{ name: 'workflow-tasks', id, list: 'history' }}>
          <Icons.History size={15} aria-hidden="true" />
          <span className="wd-history-label">{t('tasks.historyList')}</span>{' '}
          <span className="wd-count">{finished.length}</span>
        </Link>
      )}
    </div>
  );
}
