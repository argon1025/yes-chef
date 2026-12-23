import type { NodeDefinition, TaskRecord } from '@yes-chef/core/api';
import { useEffect, useRef, useState, type MouseEvent } from 'react';
import { useDeleteTaskHistory } from '../../api';
import { errorText, useLanguage, useT } from '../../i18n';
import { Link, navigate, taskRoute, type Route } from '../../router';
import { stateCaption, stateDetail, stateTone } from '../../status';
import { TaskProgressCard } from '../../tasks';
import {
  formatDateTime,
  formatDuration,
  formatHistoryTime,
  formatTokens,
  lastText,
  progressOf,
} from '../../tasks/model';
import { Alert, Button, FilterSelect, IconButton, Icons, useEscape } from '../../ui';
import { nodeName, START_BLOCK_ID } from '../../workflow';
import type { WorkflowActivity } from './tasks';

const PAGE_SIZE = 30;
type ListRoute = Extract<Route, { name: 'workflow-tasks' }>;
interface Props {
  to: ListRoute;
  activity: WorkflowActivity;
  nodes?: NodeDefinition[];
  current?: string;
}

export function WorkflowTaskList(props: Props) {
  return props.to.list === 'history' ? <HistoryList {...props} /> : <ActiveList {...props} />;
}

function useTaskList({ to, activity, nodes, current }: Props) {
  const t = useT();
  const { id, list, node } = to;
  const history = list === 'history';
  const items = history ? activity.finished : node ? (activity.byNode.get(node) ?? []) : activity.open;
  function stageName(key?: string) {
    if (!key || key === START_BLOCK_ID) return t('start.title');
    const stage = nodes?.find((item) => item.id === key);
    return stage ? nodeName(stage) : (node === key && items[0]?.current?.nodeName) || key;
  }
  const nodeTitle = node && stageName(node);
  const [filter, setFilter] = useState('');
  const [term, setTerm] = useState<string | null>(null);
  const searching = term !== null;
  const [limit, setLimit] = useState(PAGE_SIZE);
  const searchButton = useRef<HTMLButtonElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const search = term?.trim().toLowerCase();
  const visible = search ? items.filter((task) => task.title.toLowerCase().includes(search)) : items;
  const groups = Map.groupBy(visible, (row): string => (history ? (row.reason ?? '') : row.status));
  const rows = filter ? (groups.get(filter) ?? []) : visible;
  const options: Record<string, string> = history
    ? { done: t('tasks.historyDone'), failed: t('reason.failed'), closed: t('tasks.historyClosed') }
    : {
        running: t('status.running'),
        'action-required': t('tasks.attention'),
        queued: t('status.queued'),
        stopped: t('status.stopped'),
      };
  useEffect(() => {
    if (!current) return;
    const row = scroller.current?.querySelector('a[aria-current]')?.closest('li');
    if (!row) return;
    const reveal = () => row.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
    reveal();
    // The saved plan can add a second node after the selected card comes into view.
    if (history || typeof ResizeObserver === 'undefined') return;
    const initial = row.offsetHeight;
    const observer = new ResizeObserver(() => {
      if (row.offsetHeight <= initial) return;
      observer.disconnect();
      reveal();
    });
    observer.observe(row);
    return () => observer.disconnect();
  }, [current, history]);
  const change = (text: string | null, key = filter) => {
    setTerm(text);
    setFilter(key);
    setLimit(PAGE_SIZE);
    if (scroller.current) scroller.current.scrollTop = 0;
  };
  const closeSearch = () => {
    if (term) change(null);
    else setTerm(null);
    searchButton.current?.focus();
  };

  function dismiss(event: MouseEvent) {
    if (
      current &&
      event.target instanceof Element &&
      !event.target.closest('.wt-tools, li, button, a, [role="alert"]')
    ) {
      navigate(to);
    }
  }
  const showTools = !!nodeTitle || items.length > (history ? 0 : 1) || searching || !!filter;
  const searchLabel = t('screen.detail.searchTask');
  const controls = showTools && (
    <>
      {nodeTitle && (
        <Link
          className="wt-node-filter w-btn"
          to={{ name: 'workflow-tasks', id, list: 'tasks' }}
          aria-label={t('screen.detail.clearNode') + ' · ' + nodeTitle}
        >
          <Icons.Filter size={14} />
          <span className="truncate" title={nodeTitle}>
            {nodeTitle}
          </span>
          <Icons.X size={14} />
        </Link>
      )}

      {(items.length > 1 || filter) && (
        <FilterSelect
          label={t('tasks.filterStatus')}
          icon={<Icons.ListFilter size={15} />}
          value={filter}
          showCount
          onChange={(value) => change(term, value)}
          options={[
            { value: '', label: t('tasks.allStatuses'), count: visible.length },
            ...Object.entries(options).map(([value, label]) => ({
              value,
              label,
              count: groups.get(value)?.length ?? 0,
            })),
          ]}
        />
      )}
      {searching && (
        <input
          ref={input}
          autoFocus
          className="wt-search"
          type="search"
          value={term}
          onChange={(e) => change(e.target.value)}
          onKeyDown={(e) => {
            if (e.key !== 'Escape' || e.nativeEvent.isComposing || e.keyCode === 229) return;
            e.preventDefault();
            if (term) change('');
            else closeSearch();
          }}
          placeholder={searchLabel}
          aria-label={searchLabel}
        />
      )}
      <IconButton
        ref={searchButton}
        className="ml-auto"
        label={searching ? t('tasks.closeSearch') : searchLabel}
        aria-expanded={searching}
        onClick={() => (searching ? closeSearch() : setTerm(''))}
      >
        {searching ? <Icons.X size={15} /> : <Icons.Search size={15} />}
      </IconButton>
    </>
  );
  const noMatch = term || filter;
  const idle = history ? 'tasks.historyEmpty' : node ? 'screen.detail.emptyNode' : 'tasks.noneActive';
  const EmptyIcon = term ? Icons.Search : history ? Icons.History : Icons.Inbox;
  const empty = !rows.length && (
    <div className={noMatch ? 'wt-empty' : 'wd-idle'}>
      <EmptyIcon size={noMatch ? 28 : 36} />
      <span>{t(noMatch ? 'screen.detail.noMatch' : idle)}</span>
      {term && (
        <Button
          onClick={() => {
            change('');
            input.current?.focus();
          }}
        >
          {t('screen.detail.clearSearch')}
        </Button>
      )}
    </div>
  );
  return { rows, controls, empty, scroller, dismiss, stageName, limit, setLimit, options };
}

function ActiveList(props: Props) {
  const t = useT();
  const { to, current } = props;
  const { rows, controls, empty, scroller, dismiss, stageName } = useTaskList(props);
  return (
    <div className="wt-content" onClick={dismiss}>
      {controls && <div className="wt-tools">{controls}</div>}
      {empty || (
        <div className="w-scroll wt-rows" ref={scroller}>
          <ul className="wt-cards" aria-label={t('tasks.activeList')}>
            {rows.map((task) => {
              const label = task.current?.nodeName.trim() || stageName(task.current?.node);
              const step = task.current ? progressOf(task) : null;
              const hint =
                stateDetail(t, task) ||
                task.current?.review?.question ||
                task.current?.composition?.question ||
                (task.last && lastText(task.last, t)) ||
                (step ? t('tasks.stepLabel', { node: label, ...step }) : label);
              return (
                <li key={task.id}>
                  <TaskProgressCard
                    task={task}
                    selection={{
                      current: current === task.id,
                      to: current === task.id ? to : taskRoute(task, to.node),
                      hint,
                    }}
                  />
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </div>
  );
}

function HistorySummary({ task, caption }: { task: TaskRecord; caption?: string }) {
  const t = useT();
  const language = useLanguage();
  const { title, reason, updatedAt, createdAt, totalTokens } = task;
  const detail = [reason && t(`reason.${reason}`), stateDetail(t, task)].filter(Boolean).join(' · ');
  return (
    <span className="grid min-w-0 flex-1 gap-1">
      <span className="wt-row-line">
        <span className="truncate text-w-base text-w-fg" title={title}>
          {title}
        </span>
        <span className="wt-state" data-tone={stateTone(task)} title={detail || caption}>
          {caption ?? stateCaption(t, task)}
        </span>
      </span>
      <span className="wt-meta">
        <time dateTime={updatedAt} title={formatDateTime(updatedAt, language)}>
          {formatHistoryTime(updatedAt)}
        </time>
        <span>
          <span aria-hidden="true">· </span>
          {formatDuration(Date.parse(updatedAt) - Date.parse(createdAt), t)}
        </span>
        {totalTokens !== undefined && totalTokens > 0 && <span className="ml-auto">{formatTokens(totalTokens)}</span>}
      </span>
    </span>
  );
}

function HistoryList(props: Props) {
  const { to, current } = props;
  const { rows, controls, empty, scroller, dismiss, limit, setLimit, options } = useTaskList(props);
  const t = useT();
  const [selected, setSelected] = useState<Set<string> | null>(null);
  const { mutate: remove, reset, isPending, error } = useDeleteTaskHistory();
  const ids = selected ? rows.filter((row) => selected.has(row.id)).map((row) => row.id) : [];
  const all = ids.length > 0 && ids.length === rows.length;
  const shown = current ? Math.max(limit, rows.findIndex((row) => row.id === current) + 1) : limit;
  const rest = rows.length - shown;
  const cancel = () => {
    setSelected(null);
    reset();
  };
  useEscape(
    () => {
      if (scroller.current?.closest('[hidden]')) return false;
      if (!isPending) cancel();
    },
    { enabled: !!selected, capture: true },
  );

  return (
    <div className="wt-content" onClick={selected ? undefined : dismiss}>
      {(selected || controls) && (
        <div className="wt-tools">
          {selected ? (
            <>
              <label className="wt-select-all">
                <input
                  type="checkbox"
                  className="size-4 accent-w-blue"
                  checked={all}
                  ref={(el) => {
                    if (el) el.indeterminate = ids.length > 0 && !all;
                  }}
                  disabled={isPending || !rows.length}
                  onChange={(e) => setSelected(new Set(e.target.checked ? rows.map((row) => row.id) : []))}
                />
                <span>{t('start.selectAll')}</span>
              </label>
              <Button variant="quiet" className="ml-auto" onClick={cancel} disabled={isPending}>
                {t('action.cancel')}
              </Button>
              <Button
                variant="danger"
                disabled={!ids.length || isPending}
                aria-label={isPending ? t('tasks.cleanup.busy') : t('tasks.cleanup.delete', { count: ids.length })}
                aria-description={t('tasks.cleanup.warning')}
                title={t('tasks.cleanup.warning')}
                onClick={() =>
                  remove(
                    { workflow: to.id, taskIds: ids },
                    {
                      onSuccess: () => {
                        cancel();
                        if (current && ids.includes(current)) navigate(to);
                      },
                    },
                  )
                }
              >
                <Icons.Trash2 size={14} />
                {isPending
                  ? t('tasks.cleanup.busy')
                  : ids.length
                    ? t('tasks.cleanup.selected', { count: ids.length })
                    : t('action.delete')}
              </Button>
            </>
          ) : (
            <>
              {controls}
              <IconButton label={t('action.delete')} disabled={!rows.length} onClick={() => setSelected(new Set())}>
                <Icons.Trash2 size={15} />
              </IconButton>
            </>
          )}
        </div>
      )}
      {error && <Alert>{errorText(t, error)}</Alert>}
      {empty || (
        <div className="w-scroll wt-rows" ref={scroller}>
          <ul aria-label={t('tasks.historyList')} aria-description={t('tasks.historyUnits')}>
            {rows.slice(0, shown).map((row) => {
              const contents = (
                <>
                  {selected && (
                    <input
                      type="checkbox"
                      className="size-4 shrink-0 accent-w-blue"
                      checked={selected.has(row.id)}
                      disabled={isPending}
                      onChange={() => setSelected(selected.symmetricDifference(new Set([row.id])))}
                    />
                  )}
                  <HistorySummary task={row} caption={row.reason && options[row.reason]} />
                </>
              );
              return (
                <li key={row.id}>
                  {selected ? (
                    <label className="wt-row">{contents}</label>
                  ) : (
                    <Link
                      to={row.id === current ? to : taskRoute(row)}
                      className="wt-row"
                      aria-current={row.id === current ? 'true' : undefined}
                    >
                      {contents}
                    </Link>
                  )}
                </li>
              );
            })}
          </ul>
          {rest > 0 && (
            <Button variant="quiet" className="mt-1" onClick={() => setLimit(shown + PAGE_SIZE)}>
              {t('tasks.historyMore', { count: Math.min(rest, PAGE_SIZE) })}
            </Button>
          )}
        </div>
      )}
    </div>
  );
}
