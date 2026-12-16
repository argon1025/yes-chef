import { useRef, useState } from 'react';
import type { PluginIndex } from '../../plugins/model';
import type { TriggerDefinition } from '@yes-chef/core/api';
import { useCreateTask, useList, useRefreshList, useTasks } from '../../api';
import { errorText, useLanguage, useT } from '../../i18n';
import { formatDateTime } from '../../tasks/model';
import { Alert, Badge, Button, Spinner, QueryStatus, Icons } from '../../ui';
import { Dialog } from '../../ui/Dialog';
import { filterRows, listRows } from './list';
import { triggerTitle } from './triggers';
import './list-dialog.css';

interface ListDialogProps {
  plugins: PluginIndex;
  batch?: boolean;
  workflowId: string;
  /** A manual or Cron trigger with a list source (`from`) */
  trigger: TriggerDefinition;
  onClose(): void;
}

/** A single pick starts a task immediately. In batch mode, only the footer submits the selection. */
export function ListDialog({ workflowId, trigger, plugins, onClose, batch = false }: ListDialogProps) {
  const t = useT();
  const language = useLanguage();
  const list = useList(workflowId, trigger.id);
  const tasks = useTasks({ workflow: workflowId });
  const refresh = useRefreshList();
  const create = useCreateTask();
  const table = useRef<HTMLDivElement>(null);
  const [search, setSearch] = useState('');
  const [checked, setChecked] = useState<Set<string>>(() => new Set());
  const rows = list.data ? listRows(trigger.id, list.data, tasks.data) : [];
  const visible = filterRows(rows, search);
  const ids = rows.filter(({ item }) => checked.has(item.id)).map(({ item }) => item.id);
  const selected = visible.filter(({ item }) => checked.has(item.id)).length;
  const hasKey = rows.some((row) => row.key);
  const hasStatus = rows.some((row) => row.status);
  const hasTasks = rows.some((row) => row.taken);
  const placeholder = t(
    hasStatus
      ? 'screen.detail.list.search'
      : hasKey
        ? 'screen.detail.list.searchKey'
        : 'screen.detail.list.searchTitle',
  );
  const fetching = list.data?.status === 'fetching' || refresh.isPending;
  const disabled = create.isPending || (batch && fetching);

  function submit(items: string[]) {
    create.mutate({ workflow: workflowId, trigger: trigger.id, items }, { onSuccess: () => setChecked(new Set()) });
  }

  function select(items: string[], value: boolean) {
    const next = new Set(checked);
    for (const id of items) {
      if (value) next.add(id);
      else next.delete(id);
    }
    setChecked(next);
  }

  return (
    <Dialog
      open
      size="xl"
      bodyLayout="fit"
      title={triggerTitle(t, trigger, plugins)}
      onClose={onClose}
      footer={
        rows.length > 0 && (
          <div className="flex w-full flex-wrap items-center justify-between gap-2">
            <p className="w-hint">{t(batch ? 'start.batchPick' : 'screen.detail.list.hint')}</p>
            {batch && (
              <div className="ml-auto flex items-center gap-3">
                {ids.length > selected && (
                  <span className="text-w-sm text-w-fg-2">
                    {t('screen.detail.list.hidden', { count: ids.length - selected })}
                  </span>
                )}
                <Button variant="primary" disabled={!ids.length || disabled} onClick={() => submit(ids)}>
                  {t('start.create', { count: ids.length })}
                </Button>
              </div>
            )}
          </div>
        )
      }
    >
      {!list.isSuccess ? (
        <QueryStatus query={list} layout="inline" />
      ) : (
        <div className="flex min-h-0 flex-col gap-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            {rows.length > 0 && (
              <div className="flex min-w-0 flex-1 items-center gap-3 max-sm:basis-full">
                <div className="relative max-w-sm min-w-0 flex-1">
                  <Icons.Search
                    size={15}
                    className="pointer-events-none absolute top-1/2 left-2.5 -translate-y-1/2 text-w-fg-3"
                  />
                  <input
                    type="search"
                    className="w-input pl-8"
                    aria-label={placeholder}
                    placeholder={placeholder}
                    value={search}
                    onChange={(event) => {
                      setSearch(event.target.value);
                      if (table.current) table.current.scrollTop = 0;
                    }}
                  />
                </div>
                <span aria-live="polite" className="shrink-0 text-w-sm font-medium text-w-fg-2">
                  {search.trim()
                    ? t('screen.detail.list.matches', { total: rows.length, count: visible.length })
                    : t('screen.detail.list.count', { total: rows.length })}
                </span>
              </div>
            )}
            <div className="ml-auto flex items-center gap-3">
              {fetching && <Spinner label={t('screen.detail.list.fetching')} />}
              {list.data.fetchedAt ? (
                <time className="text-w-sm text-w-fg-2" dateTime={list.data.fetchedAt}>
                  {t('screen.detail.list.fetchedAt', { time: formatDateTime(list.data.fetchedAt, language) })}
                </time>
              ) : list.data.status !== 'error' && !fetching ? (
                <p className="w-hint">{t('screen.detail.list.never')}</p>
              ) : null}
              <Button
                disabled={fetching || create.isPending}
                onClick={() => {
                  if (batch) setChecked(new Set());
                  refresh.mutate({ workflow: workflowId, trigger: trigger.id });
                }}
              >
                <Icons.RefreshCw size={14} />
                {t('action.refresh')}
              </Button>
            </div>
          </div>
          {list.data.status === 'error' ? (
            <Alert>{t('screen.detail.list.failed', { error: list.data.error ? t(list.data.error) : '' })}</Alert>
          ) : null}
          {refresh.isError ? <Alert>{errorText(t, refresh.error)}</Alert> : null}
          {create.isError ? <Alert>{errorText(t, create.error)}</Alert> : null}
          {create.isSuccess ? (
            <p role="status" className="text-w-sm text-w-green">
              {t('screen.detail.list.created', { title: create.data.title })}
            </p>
          ) : null}
          {rows.length > 0 ? (
            <div ref={table} className="w-scroll min-h-0 overflow-auto rounded-w-md border border-w-line">
              <table
                aria-label={t('screen.detail.list.items')}
                className="wd-list-table w-full border-separate border-spacing-0 text-left"
              >
                <thead className="sticky top-0 z-10 bg-w-sunken text-w-sm text-w-fg-2">
                  <tr>
                    {batch && (
                      <th scope="col" className="w-1">
                        <input
                          type="checkbox"
                          className="block size-4 accent-w-blue"
                          aria-label={t(search.trim() ? 'screen.detail.list.selectMatches' : 'start.selectAll')}
                          checked={visible.length > 0 && selected === visible.length}
                          ref={(box) => {
                            if (box) box.indeterminate = selected > 0 && selected < visible.length;
                          }}
                          disabled={disabled || !visible.length}
                          onChange={(event) =>
                            select(
                              visible.map(({ item }) => item.id),
                              event.target.checked,
                            )
                          }
                        />
                      </th>
                    )}
                    {hasKey && (
                      <th scope="col" className="max-sm:hidden">
                        {t('screen.detail.list.key')}
                      </th>
                    )}
                    <th scope="col">{t('screen.detail.list.title')}</th>
                    {hasStatus && (
                      <th scope="col" className="max-sm:hidden">
                        {t('screen.detail.list.status')}
                      </th>
                    )}
                    {hasTasks && (
                      <th scope="col" className="max-sm:hidden">
                        {t('screen.detail.list.task')}
                      </th>
                    )}
                  </tr>
                </thead>
                <tbody>
                  {visible.map(({ item, taken, key, title, status, detail }) => (
                    <tr
                      key={item.id}
                      data-selected={checked.has(item.id) || undefined}
                      className="relative focus-within:bg-w-hover hover:bg-w-hover data-selected:bg-w-blue/10"
                    >
                      {batch && (
                        <td>
                          {checked.has(item.id) ? (
                            <Icons.SquareCheck size={16} className="text-w-blue" />
                          ) : (
                            <Icons.Square size={16} className="text-w-fg-3" />
                          )}
                        </td>
                      )}
                      {hasKey && (
                        <td className="w-mono w-px font-medium text-w-blue">
                          <span className="block w-max max-w-48 wrap-anywhere">{key}</span>
                        </td>
                      )}
                      <td className="max-sm:order-last max-sm:basis-full">
                        <button
                          type="button"
                          disabled={disabled}
                          aria-label={[key, title, detail, status, taken && t('screen.detail.list.taken')]
                            .filter(Boolean)
                            .join(' ')}
                          aria-pressed={batch ? checked.has(item.id) : undefined}
                          aria-busy={create.isPending && create.variables.items?.includes(item.id)}
                          className="block w-full text-left leading-5 font-medium wrap-anywhere break-keep after:absolute after:inset-0 disabled:opacity-60"
                          onClick={() => (batch ? select([item.id], !checked.has(item.id)) : submit([item.id]))}
                        >
                          {title}
                          {detail && <span className="w-mono block text-w-fg-3">{detail}</span>}
                        </button>
                      </td>
                      {hasStatus && (
                        <td className="w-px">
                          {status && (
                            <Badge className="max-w-48 bg-w-hover">
                              <span className="truncate" title={status}>
                                {status}
                              </span>
                            </Badge>
                          )}
                        </td>
                      )}
                      {hasTasks && (
                        <td className="w-px">{taken && <Badge tone="amber">{t('screen.detail.list.taken')}</Badge>}</td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
              {!visible.length && <p className="p-8 text-center text-w-fg-3">{t('nav.noResults')}</p>}
            </div>
          ) : list.data.fetchedAt ? (
            <p className="text-w-fg-3">{t('screen.detail.list.empty')}</p>
          ) : null}
        </div>
      )}
    </Dialog>
  );
}
