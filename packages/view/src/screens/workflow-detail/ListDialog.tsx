import { useState } from 'react';
import type { PluginIndex } from '../../plugins/model';
import type { TriggerDefinition } from '@yes-chef/core/api';
import { useCreateTask, useList, useRefreshList, useTasks } from '../../api';
import { errorText, useLanguage, useT } from '../../i18n';
import { formatDateTime } from '../../tasks/model';
import { Alert, Badge, Button, Spinner, QueryStatus, Icons } from '../../ui';
import { Dialog } from '../../ui/Dialog';
import { listRows } from './list';
import { triggerTitle } from './triggers';

interface ListDialogProps {
  plugins: PluginIndex;
  batch?: boolean;
  workflowId: string;
  /** A manual or Cron trigger with a list source (`from`) */
  trigger: TriggerDefinition;
  onClose(): void;
}

/**
 * List selection window. Per-item mode creates the task immediately on click, while bulk mode creates the task when
 * selection is confirmed. You can also reselect items that already have tasks.
 */
export function ListDialog({ workflowId, trigger, plugins, onClose, batch = false }: ListDialogProps) {
  const t = useT();
  const language = useLanguage();
  const list = useList(workflowId, trigger.id);
  const tasks = useTasks({ workflow: workflowId });
  const refresh = useRefreshList();
  const [checked, setChecked] = useState<Set<string>>(() => new Set());
  const rows = list.data ? listRows(trigger.id, list.data, tasks.data) : [];
  const ids = rows.filter(({ item }) => checked.has(item.id)).map(({ item }) => item.id);
  const create = useCreateTask();
  // The previous item remains visible during the fetch process.
  const fetching = list.data?.status === 'fetching' || refresh.isPending;

  return (
    <Dialog
      open
      title={triggerTitle(t, trigger, plugins)}
      onClose={onClose}
      footer={
        batch &&
        rows.length > 0 && (
          <div className="flex w-full items-center justify-between gap-3">
            <label className="flex items-center gap-2 text-w-sm">
              <input
                type="checkbox"
                className="accent-w-blue"
                checked={ids.length === rows.length}
                disabled={create.isPending || fetching}
                onChange={(event) => setChecked(new Set(event.target.checked ? rows.map(({ item }) => item.id) : []))}
              />
              {t('start.selectAll')}
            </label>
            <Button
              variant="primary"
              disabled={!ids.length || create.isPending || fetching}
              onClick={() =>
                create.mutate(
                  { workflow: workflowId, trigger: trigger.id, items: ids },
                  { onSuccess: () => setChecked(new Set()) },
                )
              }
            >
              {t('start.create', { count: ids.length })}
            </Button>
          </div>
        )
      }
    >
      {!list.isSuccess ? (
        <QueryStatus query={list} layout="inline" />
      ) : (
        <div className="flex flex-col gap-3">
          <div className="flex items-center gap-3">
            <p className="min-w-0 flex-1 text-w-sm text-w-fg-2">
              {list.data.fetchedAt
                ? t('screen.detail.list.fetchedAt', { time: formatDateTime(list.data.fetchedAt, language) })
                : t('screen.detail.list.never')}
            </p>
            {fetching ? <Spinner label={t('screen.detail.list.fetching')} /> : null}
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
          {list.data.status === 'error' ? (
            <Alert>{t('screen.detail.list.failed', { error: list.data.error ?? '' })}</Alert>
          ) : null}
          {refresh.isError ? <Alert>{errorText(t, refresh.error)}</Alert> : null}
          {create.isError ? <Alert>{errorText(t, create.error)}</Alert> : null}
          {create.isSuccess ? (
            <p role="status" className="text-w-sm text-w-green">
              {t('screen.detail.list.created', { title: create.data.title })}
            </p>
          ) : null}
          {list.data.items.length > 0 ? (
            <>
              <p className="w-hint">{t(batch ? 'start.batchPick' : 'screen.detail.list.hint')}</p>
              <ul aria-label={t('screen.detail.list.items')} className="flex flex-col gap-0.5">
                {rows.map(({ item, taken }) => (
                  <li key={item.id}>
                    <button
                      type="button"
                      disabled={create.isPending || (batch && fetching)}
                      aria-pressed={batch ? checked.has(item.id) : undefined}
                      aria-busy={create.isPending && create.variables.items?.includes(item.id)}
                      className="flex w-full items-center gap-3 rounded-w px-2.5 py-2 text-left transition-colors hover:bg-w-hover disabled:opacity-60"
                      onClick={() => {
                        if (!batch)
                          return create.mutate({ workflow: workflowId, trigger: trigger.id, items: [item.id] });
                        const next = new Set(checked);
                        if (next.has(item.id)) next.delete(item.id);
                        else next.add(item.id);
                        setChecked(next);
                      }}
                    >
                      {batch &&
                        (checked.has(item.id) ? (
                          <Icons.SquareCheck size={16} className="text-w-blue" />
                        ) : (
                          <Icons.Square size={16} className="text-w-fg-3" />
                        ))}
                      <span className="flex min-w-0 flex-1 flex-col">
                        <span className="truncate font-medium">{item.title}</span>
                        <span className="w-mono truncate text-w-fg-3">{item.id}</span>
                      </span>
                      {taken ? <Badge tone="amber">{t('screen.detail.list.taken')}</Badge> : null}
                    </button>
                  </li>
                ))}
              </ul>
            </>
          ) : list.data.fetchedAt ? (
            <p className="text-w-fg-3">{t('screen.detail.list.empty')}</p>
          ) : null}
        </div>
      )}
    </Dialog>
  );
}
