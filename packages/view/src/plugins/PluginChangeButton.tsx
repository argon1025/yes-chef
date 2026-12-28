import type { PluginInfo, PluginChange } from '@yes-chef/core/api';
import { useState } from 'react';
import { ApiRequestError, useChangePlugin, type MarketEntry } from '../api';
import { errorText, useLanguage, useT } from '../i18n';
import { Alert, Button, IconButton, Icons } from '../ui';
import { Dialog } from '../ui/Dialog';

export function RemovePlugin({ plugin }: { plugin: PluginInfo }) {
  if (!plugin.market || !plugin.version || plugin.builtin) return null;
  return (
    <PluginChangeButton
      name={plugin.name}
      request={{ action: 'remove', id: plugin.id, market: plugin.market, version: plugin.version }}
    />
  );
}

export function MarketButton({ entry, previous }: { entry: MarketEntry; previous?: string }) {
  const lang = useLanguage();
  const { plugin, market, revision, busy } = entry;
  return (
    <PluginChangeButton
      name={plugin.name[lang]}
      url={market.url}
      previous={previous}
      disabled={busy}
      request={{
        action: previous ? 'update' : 'install',
        id: plugin.id,
        market: market.id,
        version: plugin.version,
        revision,
      }}
    />
  );
}

interface ChangeProps {
  request: PluginChange;
  name: string;
  url?: string;
  previous?: string;
  disabled?: boolean;
}

function PluginChangeButton(props: ChangeProps) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const label = t(`market.${props.request.action}`);
  return (
    <>
      {props.request.action === 'remove' ? (
        <IconButton className="text-w-fg-3" label={label} onClick={() => setOpen(true)}>
          <Icons.Trash2 size={15} />
        </IconButton>
      ) : (
        <Button variant="primary" className="ml-auto" disabled={props.disabled} onClick={() => setOpen(true)}>
          <Icons.Download size={14} />
          {label}
        </Button>
      )}
      {open && <ChangeDialog {...props} label={label} onClose={() => setOpen(false)} />}
    </>
  );
}

function ChangeDialog({
  request,
  name,
  url,
  previous,
  disabled,
  label,
  onClose,
}: ChangeProps & { label: string; onClose(): void }) {
  const t = useT();
  const change = useChangePlugin();
  const failure = change.error instanceof ApiRequestError && change.error.issues.length ? change.error : undefined;
  const remove = request.action === 'remove';
  const close = () => {
    if (!change.isPending) onClose();
  };
  return (
    <Dialog
      open
      onClose={close}
      title={t('market.title', { name, action: label })}
      footer={failure ? <Button onClick={close}>{t('common.close')}</Button> : undefined}
      confirm={
        failure
          ? undefined
          : {
              label: change.isPending ? t('market.pending') : label,
              danger: remove,
              disabled: disabled || change.isPending,
              onClick: () => change.mutate(request, { onSuccess: onClose }),
            }
      }
    >
      <div className="flex flex-col gap-3">
        <p className="font-medium">
          {name} · {previous && previous + ' → '}
          {request.version}
        </p>
        {url && <p className="w-mono break-all text-w-fg-3">{url}</p>}
        <p>{t(remove ? 'market.keep' : 'market.trust')}</p>
        {failure ? (
          <div role="alert" className="flex flex-col gap-2 border-t border-w-line pt-3">
            <p className="font-medium text-w-red">{t(failure.diagnostic)}</p>
            <ul className="list-disc pl-5 text-w-fg-2">
              {failure.issues.map((issue) => (
                <li key={issue.message}>{t(issue)}</li>
              ))}
            </ul>
            {request.action === 'update' && <p>{t('market.reinstall')}</p>}
          </div>
        ) : (
          change.isError && <Alert>{errorText(t, change.error)}</Alert>
        )}
      </div>
    </Dialog>
  );
}
