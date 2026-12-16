import type { TaskRecord } from '@yes-chef/core/api';
import { useId, useMemo, useState, type ReactNode } from 'react';
import { useAgents } from '../api';
import { useLanguage, useT } from '../i18n';
import { Link, type Route } from '../router';
import { stateLabel, stateTone } from '../status';
import { Button, cx, Icons } from '../ui';
import { formatCost, formatDateTime, formatDuration, formatFinishedAt } from './format';
import { useNow } from './now';
import { splitTasks } from './status';
import { TaskCard, TaskStateIcon } from './TaskCard';
import './tasks.css';

export const HISTORY_PAGE = 30;

export interface TaskListProps {
  /** Clicking a task takes you to the appropriate location. This is the URL to open the task conversation. */
  linkTo: (task: TaskRecord) => Route;
  workflowName?: (task: TaskRecord) => string | undefined;
}

export interface TaskBoardProps extends TaskListProps {
  /** List of tasks. If undefined, it means it's currently being loaded. */
  tasks: readonly TaskRecord[] | undefined;
  runningEmpty?: ReactNode;
  className?: string;
}

export function TaskBoard({ tasks, className, runningEmpty, ...links }: TaskBoardProps) {
  const split = useMemo(() => tasks && splitTasks(tasks), [tasks]);
  return (
    <div className={cx('@container min-h-0', className)}>
      <div className="flex h-full min-h-0 flex-col @min-[680px]:flex-row">
        <TaskColumn tasks={split?.open} empty={runningEmpty} {...links} />
        <TaskColumn history tasks={split?.finished} {...links} />
      </div>
    </div>
  );
}

type Rows = TaskListProps & { tasks: readonly TaskRecord[] };
type Column = Pick<TaskBoardProps, 'tasks' | keyof TaskListProps> & { history?: boolean; empty?: ReactNode };

function TaskColumn({ tasks, history = false, empty, ...links }: Column) {
  const id = useId();
  const t = useT();
  const [limit, setLimit] = useState(HISTORY_PAGE);
  const rest = history && tasks ? tasks.length - limit : 0;
  const Icon = history ? Icons.History : Icons.Inbox;
  return (
    <section
      aria-labelledby={id}
      className={cx(
        'flex min-h-0 flex-1 flex-col',
        history
          ? 'border-t border-w-line @min-[680px]:w-[clamp(284px,34%,450px)] @min-[680px]:flex-none @min-[680px]:border-t-0 @min-[680px]:border-l'
          : 'min-w-0',
      )}
    >
      <h2 id={id} className="flex shrink-0 items-center gap-2 px-5 pt-4 pb-3 text-w-md font-semibold">
        <span className="text-w-fg-3">
          <Icon size={16} />
        </span>
        {t(history ? 'tasks.history' : 'tasks.running')}{' '}
        {tasks && <span className="text-w-sm font-normal text-w-fg-3">{tasks.length}</span>}
      </h2>
      <div className={cx('w-scroll min-h-0 flex-1 overflow-y-auto', history ? 'px-3 pb-3' : 'px-5 pb-4')}>
        {!tasks ? (
          <Placeholder history={history} />
        ) : tasks.length === 0 ? (
          <p className={cx('py-1 text-w-fg-3', history && 'px-1.5')}>
            {empty ?? t(history ? 'tasks.historyEmpty' : 'tasks.runningEmpty')}
          </p>
        ) : (
          <ul
            aria-labelledby={id}
            className={
              history
                ? 'grid grid-cols-[auto_minmax(0,1fr)_auto] gap-x-2.5'
                : '@container [&>li+li]:border-t [&>li+li]:border-w-line'
            }
          >
            {history ? <History tasks={tasks.slice(0, limit)} {...links} /> : <Cards tasks={tasks} {...links} />}
          </ul>
        )}
        {rest > 0 && (
          <Button variant="quiet" className="mt-1" onClick={() => setLimit(limit + HISTORY_PAGE)}>
            {t('tasks.historyMore', { count: Math.min(rest, HISTORY_PAGE) })}
          </Button>
        )}
      </div>
    </section>
  );
}

function Placeholder({ history }: { history: boolean }) {
  const t = useT();
  const bar = (width: number) => (
    <span key={width} className="block h-2.5 rounded-[5px] bg-w-hover" style={{ width: `${width}%` }} />
  );
  return (
    <div role="status" aria-label={t('common.loading')}>
      {history ? (
        <div className="flex flex-col gap-3 px-2 py-1.5">{[70, 52, 62].map(bar)}</div>
      ) : (
        [64, 48].map((width) => (
          <div key={width} className="tk-card pointer-events-none h-[104px] justify-center">
            {bar(width)}
            {bar(36)}
          </div>
        ))
      )}
    </div>
  );
}

// Subscribe to only one card for the entire list of tasks with the same model and visual.
function Cards({ tasks, linkTo, workflowName }: Rows) {
  const agents = useAgents().data;
  const now = useNow();
  return tasks.map((task) => (
    <li key={task.id} className="flex min-w-0">
      <TaskCard task={task} to={linkTo(task)} workflowName={workflowName?.(task)} agents={agents} now={now} />
    </li>
  ));
}

function History({ tasks, linkTo, workflowName }: Rows) {
  const t = useT();
  const language = useLanguage();
  const now = useNow();
  return tasks.map((task) => {
    const state = task.reason ? t(`reason.${task.reason}`) : stateLabel(t, task);
    const workflow = workflowName?.(task);
    return (
      <li key={task.id} className="col-span-full grid grid-cols-subgrid items-center">
        <Link to={linkTo(task)} className="tk-history-row">
          <span
            role="img"
            aria-label={state}
            title={state}
            className="row-span-2 grid size-4 place-items-center text-(--tone)"
            data-tone={stateTone(task)}
          >
            <TaskStateIcon task={task} />
          </span>
          <span className="row-span-2 flex min-w-0 flex-col">
            <span className="truncate font-medium" title={task.title}>
              {task.title}
            </span>
            <span className="flex min-w-0 items-center gap-1.5 text-w-xs" data-tone={stateTone(task)}>
              <span className="shrink-0 font-medium text-(--tone)">
                {task.reason === 'done' ? t('outcome.done') : state}
              </span>
              {task.statusMemo && (
                <span className="truncate text-w-fg-2" title={task.statusMemo}>
                  {task.statusMemo}
                </span>
              )}
            </span>
            {workflow ? (
              <span className="truncate text-w-xs text-w-fg-3" title={workflow}>
                {workflow}
              </span>
            ) : null}
          </span>
          <time
            dateTime={task.updatedAt}
            title={t('tasks.finishedAt', { time: formatDateTime(task.updatedAt, language) })}
            className="text-right text-w-sm whitespace-nowrap text-w-fg-3 tabular-nums"
          >
            {formatFinishedAt(task.updatedAt, now, language)}
          </time>
          <span className="tk-history-info flex items-center justify-end gap-1.5 text-right text-[11px] leading-[18px] whitespace-nowrap text-w-fg-3 tabular-nums">
            <span title={t('tasks.took')}>
              {formatDuration(Date.parse(task.updatedAt) - Date.parse(task.createdAt), t)}
            </span>
            <span title={task.costUsd !== undefined ? t('tasks.cost.title') : undefined}>
              {task.costUsd !== undefined ? formatCost(task.costUsd) : null}
            </span>
          </span>
        </Link>
      </li>
    );
  });
}
