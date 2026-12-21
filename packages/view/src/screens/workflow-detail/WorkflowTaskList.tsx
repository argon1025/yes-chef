import type { NodeDefinition, TaskRecord } from '@yes-chef/core/api';
import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { useDeleteTaskHistory } from '../../api';
import { NodeIcon } from '../../graph/NodeIcon';
import { errorText, useLanguage, useT } from '../../i18n';
import { useCatalog } from '../../plugins/catalog';
import { Link, taskRoute } from '../../router';
import { stateCaption, stateDetail, stateTone } from '../../status';
import { TaskStateIcon, useNow } from '../../tasks';
import { formatDateTime, formatDuration, lastText, progressOf, taskTriggerText } from '../../tasks/model';
import { Alert, Button, Icons } from '../../ui';
import { nodeName } from '../../workflow';

const PAGE_SIZE = 30;
interface Props {
  id: string;
  items: TaskRecord[];
  nodes: ReadonlyMap<string, NodeDefinition>;
  history: boolean;
  nodeTitle?: string;
}

export function WorkflowTaskList({ id, items, nodes, history, nodeTitle }: Props) {
  const t = useT();
  const [filter, setFilter] = useState('');
  const [term, setTerm] = useState('');
  const [limit, setLimit] = useState(PAGE_SIZE);
  const [selected, setSelected] = useState<Set<string> | null>(null);
  const { mutate: remove, reset, isPending, error } = useDeleteTaskHistory();
  const warning = useId();
  const input = useRef<HTMLInputElement>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const search = term.trim().toLowerCase();
  const visible = search ? items.filter((task) => task.title.toLowerCase().includes(search)) : items;
  const options: [string, string][] = history
    ? [
        ['done', t('outcome.done')],
        ['failed', t('reason.failed')],
        ['closed', t('reason.closed')],
      ]
    : [
        ['running', t('status.running')],
        ['action-required', t('tasks.attention')],
        ['queued', t('status.queued')],
        ['stopped', t('status.stopped')],
      ];
  const matches = (row: TaskRecord, key: string) => (history ? row.reason : row.status) === key;
  const groups = options
    .map(([key, label]) => ({ key, label, count: visible.filter((row) => matches(row, key)).length }))
    .filter((group) => group.count || group.key === filter);
  const rows = filter ? visible.filter((row) => matches(row, filter)) : visible;
  const ids = selected ? rows.filter((row) => selected.has(row.id)).map((row) => row.id) : [];
  const all = ids.length > 0 && ids.length === rows.length;
  const rest = history ? rows.length - limit : 0;
  const choosing = selected !== null;
  const cancel = useCallback(() => {
    setSelected(null);
    reset();
  }, [reset]);
  const change = (text: string, key = filter) => {
    setTerm(text);
    setFilter(key);
    setLimit(PAGE_SIZE);
    if (scroller.current) scroller.current.scrollTop = 0;
  };
  useEffect(() => {
    if (!choosing) return;
    const escape = (event: KeyboardEvent) => {
      if (
        event.key !== 'Escape' ||
        event.defaultPrevented ||
        event.isComposing ||
        document.querySelector('[aria-modal="true"]')
      )
        return;
      event.preventDefault();
      if (!isPending) cancel();
    };
    document.addEventListener('keydown', escape, true);
    return () => document.removeEventListener('keydown', escape, true);
  }, [choosing, isPending, cancel]);

  return (
    <div className="wt-content">
      {(nodeTitle || items.length > 0 || choosing || term || filter) && (
        <div className="wt-tools">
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
          {choosing ? (
            <>
              <label className="flex cursor-pointer items-center gap-2.5 pl-3">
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
                {t('start.selectAll')} · {rows.length}
              </label>
              <Button variant="quiet" className="ml-auto" onClick={cancel} disabled={isPending}>
                {t('action.cancel')}
              </Button>
              <Button
                variant="danger"
                disabled={!ids.length || isPending}
                aria-describedby={warning}
                onClick={() => remove({ workflow: id, taskIds: ids }, { onSuccess: cancel })}
              >
                {isPending ? t('tasks.cleanup.busy') : t('tasks.cleanup.delete', { count: ids.length })}
              </Button>
            </>
          ) : (
            <>
              <div className="wt-filters">
                {[{ key: '', label: t('tasks.all'), count: visible.length }, ...groups].map(({ key, label, count }) => (
                  <button type="button" key={key} aria-pressed={filter === key} onClick={() => change(term, key)}>
                    {label}
                    <span>{count}</span>
                  </button>
                ))}
              </div>
              <label className="wt-search">
                <Icons.Search size={15} />
                <input
                  ref={input}
                  type="search"
                  value={term}
                  onChange={(e) => change(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Escape' && term && !e.nativeEvent.isComposing) {
                      e.preventDefault();
                      change('');
                    }
                  }}
                  placeholder={t('screen.detail.searchTask')}
                  aria-label={t('screen.detail.searchTask')}
                />
              </label>
              {history && (
                <Button variant="quiet" disabled={!rows.length} onClick={() => setSelected(new Set())}>
                  <Icons.Trash2 size={14} />
                  {t('action.delete')}
                </Button>
              )}
            </>
          )}
        </div>
      )}
      {choosing && (
        <p id={warning} className="flex items-center gap-2 px-3 pb-3 text-w-sm text-w-fg-2">
          <Icons.TriangleAlert size={14} className="shrink-0 text-w-amber" />
          {t('tasks.cleanup.warning')}
        </p>
      )}
      {error && <Alert>{errorText(t, error)}</Alert>}
      {!rows.length ? (
        <div className="wt-empty">
          {term ? <Icons.Search size={28} /> : history ? <Icons.History size={28} /> : <Icons.Inbox size={28} />}
          <div>
            {t(
              term || filter
                ? 'screen.detail.noMatch'
                : history
                  ? 'tasks.historyEmpty'
                  : nodeTitle
                    ? 'screen.detail.emptyNode'
                    : 'tasks.noneActive',
            )}
          </div>
          {term && !choosing && (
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
      ) : (
        <div className="w-scroll wt-rows" ref={scroller}>
          <div className="wt-row wt-heading" aria-hidden="true">
            <span>{t('screen.detail.taskName')}</span>
            <span>{t(history ? 'screen.detail.taskResult' : 'screen.detail.taskState')}</span>
            <span>{t(history ? 'screen.detail.finishedAt' : 'task.currentStep')}</span>
            <span>{t('trigger.title')}</span>
            <span className="text-right">{t(history ? 'tasks.took' : 'tasks.elapsed')}</span>
          </div>
          <TaskRows
            rows={history ? rows.slice(0, limit) : rows}
            nodes={nodes}
            history={history}
            selected={selected}
            pending={isPending}
            toggle={(id) => setSelected((prev) => prev && prev.symmetricDifference(new Set([id])))}
          />
          {rest > 0 && (
            <Button variant="quiet" className="mt-1" onClick={() => setLimit(limit + PAGE_SIZE)}>
              {t('tasks.historyMore', { count: Math.min(rest, PAGE_SIZE) })}
            </Button>
          )}
        </div>
      )}
    </div>
  );
}

interface RowsProps extends Pick<Props, 'nodes' | 'history'> {
  rows: TaskRecord[];
  selected: Set<string> | null;
  pending: boolean;
  toggle(id: string): void;
}

function TaskRows({ rows, nodes, history, selected, pending, toggle }: RowsProps) {
  const t = useT();
  const language = useLanguage();
  const catalog = useCatalog();
  return (
    <ul aria-label={t(history ? 'tasks.historyList' : 'tasks.activeList')}>
      {rows.map((row) => {
        const caption =
          history && row.reason
            ? t(row.reason === 'done' ? 'outcome.done' : `reason.${row.reason}`)
            : stateCaption(t, row);
        const message =
          stateDetail(t, row) ||
          row.current?.review?.question ||
          row.current?.composition?.question ||
          (!history && row.last && lastText(row.last, t));
        const step = row.current ? progressOf(row) : null;
        const stage = row.current ? nodes.get(row.current.node) : undefined;
        const label = row.current?.nodeName.trim() || (stage ? nodeName(stage) : t('start.title'));
        const stepTitle = step ? t('tasks.stepLabel', { node: label, ...step }) : label;
        const contents = (
          <>
            <span className="flex min-w-0 items-center gap-3">
              {selected && (
                <input
                  type="checkbox"
                  className="size-4 shrink-0 accent-w-blue"
                  checked={selected.has(row.id)}
                  disabled={pending}
                  onChange={() => toggle(row.id)}
                />
              )}
              <span className="flex min-w-0 flex-col gap-1">
                <span className="truncate text-w-md font-semibold text-w-fg" title={row.title}>
                  {row.title}
                </span>
                {message && (
                  <span className="truncate text-w-base text-w-fg-2" title={message}>
                    {message}
                  </span>
                )}
              </span>
            </span>
            <span className="wt-state" data-tone={stateTone(row)}>
              <TaskStateIcon task={row} />
              {caption}
            </span>
            {history ? (
              <time dateTime={row.updatedAt} className="truncate">
                {formatDateTime(row.updatedAt, language)}
              </time>
            ) : (
              <span className="wt-step" title={stepTitle}>
                <span className="wt-step-label">
                  {stage || !row.current ? (
                    <NodeIcon node={stage} start={!row.current} plugins={catalog.plugins} size={18} />
                  ) : (
                    <Icons.Box size={16} />
                  )}
                  <span className="truncate">{label}</span>
                </span>
                {step && (
                  <span className="wt-step-count">
                    <b>{step.position}</b>
                    <span>/</span>
                    {step.total}
                  </span>
                )}
              </span>
            )}
            <span className="truncate">{taskTriggerText(row.trigger, t)}</span>
            <span className="text-right">
              {history ? (
                formatDuration(Date.parse(row.updatedAt) - Date.parse(row.createdAt), t)
              ) : (
                <Elapsed since={row.createdAt} />
              )}
            </span>
            {!selected && <Icons.ChevronRight size={15} className="text-w-fg-3" />}
          </>
        );
        return (
          <li key={row.id}>
            {selected ? (
              <label className="wt-row">{contents}</label>
            ) : (
              <Link to={taskRoute(row)} className="wt-row">
                {contents}
              </Link>
            )}
          </li>
        );
      })}
    </ul>
  );
}

function Elapsed({ since }: { since: string }) {
  const t = useT();
  return formatDuration(useNow() - Date.parse(since), t);
}
