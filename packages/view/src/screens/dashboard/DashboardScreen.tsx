import type { TaskRecord } from '@yes-chef/core/api';
import { useId, useMemo, useState, type ReactNode } from 'react';
import { useTasks, useWorkflows } from '../../api';
import { useLanguage, useT } from '../../i18n';
import { Link, type Route } from '../../router';
import { TaskBoard, useNow } from '../../tasks';
import { formatCost } from '../../tasks/model';
import { STATUS_TONE } from '../../status';
import { WorkflowIcon } from '../../workflow/WorkflowIcon';
import { Select, ErrorState, Screen, Icons } from '../../ui';
import './dashboard.css';
import { Welcome } from './Welcome';
import { workflowTitle, workflowNames } from '../../workflow';
import { summarizeDashboard, type DashboardSummary } from './summary';

/** Clicking on a card or record opens a task conversation at the top of the dashboard with `#/?task=` */
const linkTo = (task: TaskRecord): Route => ({ name: 'home', task: task.id });

export function DashboardScreen() {
  const t = useT();
  const language = useLanguage();
  const tasks = useTasks();
  const workflows = useWorkflows();
  const now = useNow();
  const [filter, setFilter] = useState('');
  const choices = workflows.data && workflows.data.length > 1 ? workflows.data : undefined;
  const selected = choices?.find((item) => item.id === filter);
  if (filter && workflows.data && !selected) setFilter('');
  const visible = useMemo(
    () => (selected ? tasks.data?.filter((task) => task.workflow === selected.id) : tasks.data),
    [selected, tasks.data],
  );
  const summary = useMemo(() => (visible ? summarizeDashboard(visible, now) : undefined), [visible, now]);
  const names = useMemo(() => (workflows.data ? workflowNames(workflows.data) : undefined), [workflows.data]);
  // For workflow tasks not present in the list (deleted workflows), provide the ID. No ID is provided before
  // receiving the list
  const workflowName = (task: TaskRecord) =>
    names?.get(task.workflow) ?? (names || workflows.isError ? task.workflow : undefined);

  let body: ReactNode;
  if (tasks.isError && !tasks.data) {
    body = (
      <ErrorState title={t('screen.dashboard.tasksFailed')} error={tasks.error} onRetry={() => void tasks.refetch()} />
    );
  } else if (tasks.data?.length === 0 && workflows.data?.length === 0) {
    body = <Welcome />;
  } else {
    body = (
      <>
        <SummaryTiles summary={summary} />
        <TaskBoard
          tasks={visible}
          linkTo={linkTo}
          workflowName={selected ? undefined : workflowName}
          runningEmpty={
            visible?.length === 0 ? (
              <span className="flex flex-col items-start gap-3">
                {t('screen.dashboard.noTasks')}
                <span className="flex flex-wrap gap-1.5">
                  {(selected ? [selected] : workflows.data?.slice(0, 3))?.map((workflow) => (
                    <Link key={workflow.id} to={{ name: 'workflow', id: workflow.id }} className="w-btn max-w-full">
                      <WorkflowIcon icon={workflow.icon} size={18} />
                      <span className="truncate">{workflowTitle(workflow)}</span> <Icons.ArrowRight size={13} />
                    </Link>
                  ))}
                </span>
              </span>
            ) : undefined
          }
          className="min-h-[320px] flex-1 border-t border-w-line"
        />
      </>
    );
  }

  return (
    <Screen
      leading={<Icons.LayoutDashboard className="shrink-0 text-w-fg-3" size={17} />}
      title={t('nav.home')}
      actions={
        choices ? (
          <>
            <Select
              className="max-w-56"
              label={t('screen.dashboard.filter')}
              hideLabel
              value={selected?.id ?? ''}
              onChange={(event) => setFilter(event.target.value)}
            >
              <option value="">{t('screen.dashboard.all')}</option>
              {choices.map((workflow) => (
                <option key={workflow.id} value={workflow.id}>
                  {workflowTitle(workflow)}
                </option>
              ))}
            </Select>
            {selected && visible?.length ? (
              <Link className="w-btn" to={{ name: 'workflow', id: selected.id }}>
                {t('screen.dashboard.openWorkflow')}
              </Link>
            ) : null}
          </>
        ) : (
          <span className="flex items-center gap-1.5 text-w-sm text-w-fg-3">
            <Icons.CalendarDays size={14} />
            {new Date(now).toLocaleDateString(language, { month: 'long', day: 'numeric', weekday: 'short' })}
          </span>
        )
      }
    >
      {/* If the window is very small, maintain the minimum height of the lower section and scroll the entire view */}
      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto">{body}</div>
    </Screen>
  );
}

const tiles = [
  ['active', Icons.Activity],
  ['attention', Icons.Inbox],
  ['finishedToday', Icons.CircleCheck],
  ['costToday', Icons.CircleDollarSign],
] as const;

function SummaryTiles({ summary }: { summary: DashboardSummary | undefined }) {
  const t = useT();
  const heading = useId();
  return (
    <section aria-labelledby={heading} className="@container shrink-0 px-5 py-4">
      <h2 id={heading} className="sr-only">
        {t('screen.dashboard.summary')}
      </h2>
      <dl className="grid grid-cols-2 gap-y-4 @min-[560px]:grid-cols-4">
        {tiles.map(([name, Icon]) => {
          const cost = name === 'costToday';
          const note = cost ? t('screen.dashboard.costNote') : undefined;
          const value = summary?.[name];
          const alert = name === 'attention' && !!value;
          return (
            <div
              key={name}
              className="db-tile"
              data-alert={alert || undefined}
              title={cost ? t('tasks.cost.title') : undefined}
            >
              <dt className="flex min-w-0 items-center gap-[7px] text-[13px] font-medium text-w-fg-3">
                <span
                  className="flex shrink-0 data-tone:text-(--tone)"
                  data-tone={alert ? STATUS_TONE['action-required'] : undefined}
                  aria-hidden="true"
                >
                  <Icon size={16} />
                </span>
                <span className="truncate">{t(`screen.dashboard.${name}`)}</span>
              </dt>
              <dd className="text-[23px] leading-[30px] font-semibold tracking-[-0.03em] text-w-fg" title={note}>
                {value === undefined ? (
                  <span
                    className="db-tile-placeholder my-[7px] block h-4.5 w-10 rounded-[5px] bg-w-hover"
                    aria-hidden="true"
                  />
                ) : value === null ? (
                  <>
                    <span aria-hidden="true">—</span>
                    <span className="sr-only">{t('screen.dashboard.noCost')}</span>
                  </>
                ) : cost ? (
                  formatCost(value)
                ) : (
                  value
                )}
              </dd>
              {note && <dd className="sr-only">{note}</dd>}
            </div>
          );
        })}
      </dl>
    </section>
  );
}
