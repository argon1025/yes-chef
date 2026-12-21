import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { useLanguage, useT, type Translate } from '../../i18n';
import { Link, taskRoute } from '../../router';
import { REASON_TONE, stateTone } from '../../status';
import { REASON_ICON, TaskStateIcon } from '../../tasks';
import { formatDateTime } from '../../tasks/model';
import { Icons } from '../../ui';
import { WorkflowIcon } from '../../workflow/WorkflowIcon';
import { pageSize, type Entry, type WorkflowResults } from './activity';
import { Heading, Page, Time } from './parts';

type Scope = { focus: string; select: (id: string) => void; options: WorkflowResults[] };
const outcomes = ['done', 'failed', 'closed'] as const;
type Outcome = (typeof outcomes)[number];
const trailSize = 8;
const recentSize = 24;

function resultName(t: Translate, { task }: Entry) {
  return task.reason ? t(`reason.${task.reason}`) : t('status.finished');
}

function Trail({ entries, wide = false, filter }: { entries: Entry[]; wide?: boolean; filter?: Outcome }) {
  const t = useT();
  const lang = useLanguage();
  const limit = wide ? Math.min(recentSize, Math.max(trailSize, entries.length)) : trailSize;
  const list = entries.slice(0, limit).reverse();
  const [tip, show] = useState<{ id: string; x: number; y: number; below: boolean }>();
  const current = tip && list.find((entry) => entry.task.id === tip.id);
  const describe = (target: HTMLElement, id: string) => {
    const r = target.getBoundingClientRect();
    const x = Math.min(Math.max(r.left + r.width / 2, 132), window.innerWidth - 132);
    show({ id, x, y: r.top < 110 ? r.bottom + 8 : r.top - 8, below: r.top < 110 });
  };
  useEffect(() => {
    if (!tip) return;
    const close = () => show(undefined);
    window.addEventListener('scroll', close, true);
    window.addEventListener('resize', close);
    return () => {
      window.removeEventListener('scroll', close, true);
      window.removeEventListener('resize', close);
    };
  }, [tip]);
  return (
    <div className="db-trail" role="group" aria-label={t('screen.dashboard.trail')}>
      {Array.from({ length: limit - list.length }, (_, i) => (
        <i aria-hidden key={i} />
      ))}
      {list.map((entry) => {
        const { task, workflow } = entry;
        const label = [workflow.name, task.title, resultName(t, entry), formatDateTime(task.updatedAt, lang)].join(
          ' · ',
        );
        return (
          <Link
            key={task.id}
            to={taskRoute(task)}
            data-tone={stateTone(task)}
            aria-label={label}
            onPointerEnter={(e) => describe(e.currentTarget, task.id)}
            onPointerLeave={() => show(undefined)}
            onFocus={(e) => describe(e.currentTarget, task.id)}
            onBlur={() => show(undefined)}
            onKeyDown={(e) => {
              if (e.key === 'Escape') show(undefined);
            }}
            data-dim={(filter && task.reason !== filter) || undefined}
          >
            <i />
          </Link>
        );
      })}
      {tip &&
        current &&
        createPortal(
          <span
            role="tooltip"
            className="db-peek"
            data-tone={stateTone(current.task)}
            style={{ left: tip.x, top: tip.y, transform: tip.below ? 'translate(-50%,0)' : 'translate(-50%,-100%)' }}
          >
            <b>
              <TaskStateIcon task={current.task} />
              {resultName(t, current)}
              <time>{formatDateTime(current.task.updatedAt, lang)}</time>
            </b>
            <strong>{current.task.title}</strong>
            <span>{current.workflow.name}</span>
          </span>,
          document.body,
        )}
    </div>
  );
}

export function Recent({ entries, focus, select, options }: Scope & { entries: Entry[] }) {
  const t = useT();
  const [filter, setFilter] = useState<Outcome>();
  const categories = Map.groupBy(entries, (entry) => entry.task.reason);
  const selected = filter ? categories.get(filter) : undefined;
  if (filter && !selected) setFilter(undefined);
  const workflow = options.find((option) => option.workflow.id === focus)?.workflow;
  const name = t('screen.dashboard.recent');
  return (
    <section className="db-recent" aria-label={name}>
      <Heading icon={<Icons.History size={18} />} title={name} count={entries.length}>
        {options.length > 1 && (
          <div className="db-scope">
            {focus && (
              <button
                type="button"
                title={t('screen.dashboard.clear')}
                aria-label={t('screen.dashboard.clear')}
                onClick={() => select('')}
              >
                <Icons.X size={13} />
              </button>
            )}
            <label data-filtered={!!focus || undefined}>
              {workflow && <WorkflowIcon size={17} icon={workflow.icon} />}
              <span>{workflow?.name || t('screen.dashboard.allWorkflows')}</span>
              <Icons.ChevronDown size={13} />
              <select aria-label={t('screen.dashboard.scope')} value={focus} onChange={(e) => select(e.target.value)}>
                <option value="">{t('screen.dashboard.allWorkflows')}</option>
                {options.map(({ workflow: w }) => (
                  <option value={w.id} key={w.id}>
                    {w.name}
                  </option>
                ))}
              </select>
            </label>
          </div>
        )}
      </Heading>
      <Trail entries={entries} filter={selected ? filter : undefined} wide />
      <div className="db-labels">
        {outcomes.map((reason) => {
          const count = categories.get(reason)?.length;
          if (!count) return null;
          const Icon = REASON_ICON[reason];
          return (
            <button
              type="button"
              key={reason}
              aria-pressed={filter === reason}
              onClick={() => setFilter(filter === reason ? undefined : reason)}
              data-tone={REASON_TONE[reason]}
            >
              <Icon size={14} />
              {t(`reason.${reason}`)} <b>{count}</b>
            </button>
          );
        })}
        <span>
          {entries.length > recentSize && t('screen.dashboard.recentCount', { count: recentSize }) + ' · '}
          {t('screen.dashboard.newest')}
          <Icons.ArrowRight size={12} />
        </span>
      </div>
      <Page key={selected ? filter : 'all'} items={selected ?? entries} size={pageSize.results} name={name}>
        {(rows) => (
          <div className="db-list">
            {rows.map((entry) => {
              const { task, workflow } = entry;
              const label = resultName(t, entry);
              return (
                <Link
                  key={task.id}
                  className="db-row db-result"
                  to={taskRoute(task)}
                  title={[workflow.name, task.title, label].join(' · ')}
                >
                  <span data-tone={stateTone(task)} className="db-outcome">
                    <TaskStateIcon task={task} />
                  </span>
                  <span className="db-info">
                    <strong>{task.title}</strong>
                    <span className="db-sub">
                      {workflow.name}
                      <em
                        className={task.reason === 'done' ? 'sr-only' : 'ml-1.5 text-(--tone) not-italic'}
                        data-tone={stateTone(task)}
                      >
                        {label}
                      </em>
                    </span>
                  </span>
                  <Time iso={task.updatedAt} />
                  <Icons.ChevronRight size={13} className="db-arrow" />
                </Link>
              );
            })}
          </div>
        )}
      </Page>
    </section>
  );
}

const orders = ['recent', 'failure', 'name'] as const;

export function Overview({ groups, focus, select, options }: Scope & { groups: WorkflowResults[] }) {
  const t = useT();
  const lang = useLanguage();
  const [order, setOrder] = useState<(typeof orders)[number]>('recent');
  const name = t('screen.dashboard.overview');
  const sorted = groups.toSorted((a, b) => {
    const left = a.results[0]?.task,
      right = b.results[0]?.task;
    const alphabetic = a.workflow.name.localeCompare(b.workflow.name, lang);
    if (order === 'name') return alphabetic;
    const newest = (right?.updatedAt ?? '').localeCompare(left?.updatedAt ?? '');
    const failures = Number(right?.reason === 'failed') - Number(left?.reason === 'failed');
    return (order === 'failure' ? failures : 0) || newest || alphabetic;
  });
  return (
    <section className="db-matrix" aria-label={name}>
      <Heading icon={<Icons.Workflow size={18} />} title={name} count={groups.length}>
        <div className="db-scope">
          <label>
            <Icons.ArrowDownWideNarrow size={14} />
            <span>{t(`screen.dashboard.order.${order}`)}</span>
            <Icons.ChevronDown size={13} />
            <select
              value={order}
              onChange={(e) => setOrder(e.target.value as typeof order)}
              aria-label={t('screen.dashboard.sort')}
            >
              {orders.map((id) => (
                <option key={id} value={id}>
                  {t(`screen.dashboard.order.${id}`)}
                </option>
              ))}
            </select>
          </label>
        </div>
      </Heading>
      <Page key={order} items={sorted} size={pageSize.workflows} name={name}>
        {(rows) => (
          <div className="db-table" role="table" aria-label={name}>
            <div className="db-line db-top" role="row">
              <span role="columnheader">{t('nav.workflows')}</span>
              <span role="columnheader">
                {t('screen.dashboard.recentCount', { count: trailSize })}{' '}
                <small>
                  {t('screen.dashboard.newest')} <Icons.ArrowRight size={11} />
                </small>
              </span>
              <span role="columnheader">{t('screen.dashboard.last')}</span>
            </div>
            {rows.map(({ workflow: w, results }) => {
              const last = results[0];
              const label =
                focus === w.id ? t('screen.dashboard.clear') : t('screen.dashboard.filter', { name: w.name });
              return (
                <div role="row" className="db-line" key={w.id} data-focused={w.id === focus || undefined}>
                  <div role="cell" className="db-name">
                    <Link to={{ name: 'workflow', id: w.id }} title={w.name}>
                      <WorkflowIcon icon={w.icon} />
                      <span>{w.name}</span>
                    </Link>
                    {last && options.length > 1 && (
                      <button
                        type="button"
                        className="db-focus"
                        onClick={() => select(focus === w.id ? '' : w.id)}
                        aria-label={label}
                        title={label}
                        aria-pressed={focus === w.id}
                      >
                        <Icons.ListFilter size={14} />
                      </button>
                    )}
                  </div>
                  <div role="cell">
                    <Trail entries={results} />
                  </div>
                  <div role="cell" className="db-last">
                    {last ? (
                      <Link
                        to={{ name: 'workflow-tasks', id: w.id, list: 'history' }}
                        title={[
                          w.name,
                          t('tasks.historyList'),
                          resultName(t, last),
                          formatDateTime(last.task.updatedAt, lang),
                        ].join(' · ')}
                      >
                        <span data-tone={stateTone(last.task)}>
                          <TaskStateIcon task={last.task} />
                        </span>
                        <span className="sr-only">
                          {w.name} {t('tasks.historyList')} {resultName(t, last)}
                        </span>
                        <Time iso={last.task.updatedAt} />
                        <Icons.ChevronRight size={13} />
                      </Link>
                    ) : (
                      t('screen.dashboard.noResults')
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </Page>
    </section>
  );
}
