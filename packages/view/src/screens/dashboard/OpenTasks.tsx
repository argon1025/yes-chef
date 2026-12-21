import type { TaskRecord } from '@yes-chef/core/api';
import { useState } from 'react';
import { useT, type Translate } from '../../i18n';
import { Link, taskRoute } from '../../router';
import { displayReason, stateCaption, stateDetail, stateTone } from '../../status';
import { REASON_ICON, TaskStateIcon } from '../../tasks';
import { progressOf } from '../../tasks/model';
import { Icons } from '../../ui';
import { WorkflowIcon } from '../../workflow/WorkflowIcon';
import { groupQuestions, pageSize, type Entry } from './activity';
import { Heading, Page, Time } from './parts';

const categories = ['question', 'approval', 'review', 'error'] as const;
type Category = (typeof categories)[number];

function requestHint(t: Translate, task: TaskRecord) {
  const current = task.current;
  switch (displayReason(task)) {
    case 'question':
      return (
        current?.review?.question ||
        current?.composition?.question ||
        current?.approval?.questions?.[0]?.question ||
        (task.last?.kind === 'text' && task.last.text) ||
        current?.nodeName ||
        t('task.question.pending')
      );
    case 'approval':
      return [
        t('screen.dashboard.tool', { tool: current?.approval?.tool || t('notifications.tool') }),
        current?.nodeName,
      ]
        .filter(Boolean)
        .join(' · ');
    case 'review':
      return t('screen.dashboard.review', { node: current?.nodeName || task.title });
    default:
      return stateDetail(t, task) || current?.nodeName;
  }
}

function Request({ items }: { items: Entry[] }) {
  const [open, setOpen] = useState(false);
  const t = useT();
  const { task, workflow } = items[0]!;
  const grouped = items.length > 1;
  const hint = requestHint(t, task);
  const caption = stateCaption(t, task);
  const content = (
    <>
      <WorkflowIcon icon={workflow.icon} size={30} />
      <span className="db-info">
        <span className="db-txt">
          <strong>{grouped ? workflow.name : task.title}</strong>
          <span>{grouped ? task.current?.nodeName : workflow.name}</span>
          {grouped && <b>{t('start.n', { count: items.length })}</b>}
        </span>
        <span className="db-sub">{hint}</span>
      </span>
      <span className="db-chip" data-tone={stateTone(task)}>
        <TaskStateIcon task={task} />
        {caption}
      </span>
      <Time iso={task.updatedAt} />
      {grouped ? (
        <Icons.ChevronDown size={14} className="db-arrow" />
      ) : (
        <Icons.ChevronRight size={14} className="db-arrow" />
      )}
    </>
  );
  if (!grouped)
    return (
      <Link
        className="db-row db-need"
        to={taskRoute(task)}
        title={[workflow.name, task.title, caption, hint].filter(Boolean).join(' · ')}
      >
        {content}
      </Link>
    );
  return (
    <div className="db-pack">
      <button type="button" className="db-row db-need" aria-expanded={open} onClick={() => setOpen(!open)}>
        {content}
      </button>
      {open && (
        <div className="db-children">
          <Page items={items} size={pageSize.requests} name={t('screen.dashboard.group')}>
            {(rows) =>
              rows.map(({ task: item }) => (
                <Link key={item.id} to={taskRoute(item)} title={item.title}>
                  <strong>{item.title}</strong>
                  <Time iso={item.updatedAt} />
                  <Icons.ChevronRight size={14} />
                </Link>
              ))
            }
          </Page>
        </div>
      )}
    </div>
  );
}

export function Requests({ entries }: { entries: Entry[] }) {
  const t = useT();
  const [filter, setFilter] = useState<Category>();
  const buckets = Map.groupBy(entries, ({ task }) => (task.status === 'stopped' ? 'error' : displayReason(task)));
  const selected = filter && buckets.size > 1 ? buckets.get(filter) : undefined;
  if (filter && !selected) setFilter(undefined);
  const name = t('tasks.attention');
  return (
    <section className="db-inbox" aria-label={name}>
      <Heading icon={<Icons.Inbox size={18} />} title={name} count={entries.length}>
        {buckets.size > 1 && (
          <div className="db-filters" role="group" aria-label={t('screen.dashboard.categories')}>
            <button type="button" aria-pressed={!selected} onClick={() => setFilter(undefined)}>
              {t('tasks.all')}
            </button>
            {categories.map((id) => {
              const count = buckets.get(id)?.length ?? 0;
              const Icon = REASON_ICON[id];
              const label = `${t(id === 'error' ? 'reason.error' : `tasks.label.${id}`)} ${t('start.n', { count })}`;
              return (
                <button
                  key={id}
                  type="button"
                  data-tone={id === 'error' ? 'red' : 'amber'}
                  aria-label={label}
                  title={label}
                  aria-pressed={!!selected && filter === id}
                  disabled={!count}
                  onClick={() => setFilter(filter === id ? undefined : id)}
                >
                  <Icon size={14} />
                  {count > 99 ? '99+' : count}
                </button>
              );
            })}
          </div>
        )}
      </Heading>
      <Page
        key={selected ? filter : 'all'}
        items={groupQuestions(selected ?? entries)}
        size={pageSize.requests}
        name={name}
      >
        {(rows) => (
          <div className="db-list">
            {rows.map((items) => (
              <Request key={items[0]!.task.id} items={items} />
            ))}
          </div>
        )}
      </Page>
    </section>
  );
}

function ActiveTask({ task, workflow }: Entry) {
  const t = useT();
  const step = progressOf(task);
  const paused = task.reason === 'interrupted';
  const running = task.status === 'running';
  const note = paused ? stateDetail(t, task) || task.current?.nodeName : undefined;
  const caption = stateCaption(t, task);
  const summary = [workflow.name, task.title, caption, task.current?.nodeName, note].filter(Boolean).join(' · ');
  return (
    <Link className="db-row db-live" to={taskRoute(task)} title={summary}>
      <WorkflowIcon size={27} icon={workflow.icon} />
      <span className="db-info">
        <strong>{task.title}</strong>
        <span className="db-sub">
          {workflow.name}
          {note && <span> · {note}</span>}
        </span>
      </span>
      <span className="db-stage" data-tone={stateTone(task)} title={caption}>
        <TaskStateIcon task={task} />
        <span>{running ? task.current?.nodeName || caption : caption}</span>
        {running && step && (
          <small>
            {step.position} / {step.total}
          </small>
        )}
      </span>
      <Time iso={paused ? task.updatedAt : task.createdAt} elapsed={!paused} />
      <Icons.ChevronRight size={14} className="db-arrow" />
    </Link>
  );
}

export function ActiveTasks({ entries }: { entries: Entry[] }) {
  const t = useT();
  const name = t('screen.dashboard.active');
  return (
    <section className="db-active" aria-label={name}>
      <Heading icon={<Icons.Activity size={18} />} title={name} count={entries.length} />
      <Page items={entries} size={pageSize.active} name={name}>
        {(rows) => (
          <div className="db-list">
            {rows.map((entry) => (
              <ActiveTask key={entry.task.id} {...entry} />
            ))}
          </div>
        )}
      </Page>
    </section>
  );
}
