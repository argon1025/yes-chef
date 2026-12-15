import type { PluginInfo, PluginMarket, PluginChange } from '@yes-chef/core/api';
import { useState } from 'react';
import { ApiRequestError, useChangePlugin, useMarketCatalog } from '../../api';
import { errorText, useLanguage, useT } from '../../i18n';
import { Link } from '../../router';
import { Alert, Badge, Button, EmptyState, Icons, Input, QueryStatus, Spinner } from '../../ui';
import { Dialog } from '../../ui/Dialog';

function marketStatus(supported: boolean, version: string, market: string, current?: PluginInfo) {
  if (!supported) return 'unsupported';
  if (!current) return 'install';
  if (current.builtin || current.market !== market || !current.version) return 'conflict';
  return version.localeCompare(current.version, 'en', { numeric: true }) > 0 ? 'update' : 'installed';
}

export function Market({ market, installed }: { market: PluginMarket; installed: PluginInfo[] }) {
  const t = useT();
  const lang = useLanguage();
  const query = useMarketCatalog(market.id);
  const [filter, setFilter] = useState('');
  const catalog = query.data;
  if (!catalog || query.isError) return <QueryStatus query={query} title={t('screen.plugins.market.failed')} />;
  const matches = catalog.plugins.filter((item) =>
    [item.id, ...Object.values(item.name), ...Object.values(item.description)]
      .join(' ')
      .toLowerCase()
      .includes(filter.trim().toLowerCase()),
  );
  return (
    <>
      <div className="mb-4 flex items-center gap-2">
        <Input
          type="search"
          className="max-w-sm flex-1"
          label={t('screen.plugins.market.search')}
          hideLabel
          placeholder={t('screen.plugins.market.search')}
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
        />
        <Button variant="quiet" className="ml-auto" onClick={() => void query.refetch()} disabled={query.isFetching}>
          {query.isFetching ? <Spinner size={14} /> : <Icons.RefreshCw size={14} />} {t('action.refresh')}
        </Button>
      </div>
      {matches.length === 0 ? (
        <EmptyState title={t('screen.plugins.market.empty')} />
      ) : (
        <ul className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,320px),1fr))] gap-4">
          {matches.map(({ id, name, description, version, icon, supported }) => {
            const current = installed.find((p) => p.id === id);
            const status = marketStatus(supported, version, market.id, current);
            const title = name[lang];
            const has = current?.market === market.id;
            return (
              <li key={id} className="pg-card gap-3 rounded-w-lg p-4 shadow-(--w-shadow-sm)">
                <div className="flex items-center gap-3">
                  <img
                    width={40}
                    height={40}
                    src={'data:image/svg+xml;base64,' + icon}
                    alt=""
                    className="size-10 rounded-[10px]"
                  />
                  <div className="min-w-0">
                    <h2 className="truncate text-w-lg font-semibold">{title}</h2>
                    <div className="w-mono text-w-fg-3">
                      {status === 'update' && current ? current.version + ' → ' : ''}
                      {version}
                    </div>
                  </div>
                  {status === 'installed' && (
                    <Badge tone="green" className="ml-auto">
                      {t('screen.plugins.market.installed')}
                    </Badge>
                  )}
                </div>
                <p className="break-keep text-w-fg-2">{description[lang]}</p>
                <div className="mt-auto flex flex-wrap items-center gap-2 border-t border-w-line pt-3">
                  {has && current && <RemovePlugin plugin={current} />}
                  {status === 'install' || status === 'update' ? (
                    <ChangeButton
                      name={title}
                      url={market.url}
                      previous={current?.version}
                      disabled={query.isFetching}
                      request={{ id, version, market: market.id, action: status, revision: catalog.revision }}
                    />
                  ) : status === 'installed' ? (
                    <Link className="w-btn ml-auto" to={{ name: 'plugin', id }}>
                      {t('screen.plugins.details')}
                      <Icons.ArrowRight size={14} />
                    </Link>
                  ) : (
                    <span className="text-w-fg-3">{t(`screen.plugins.market.${status}`)}</span>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </>
  );
}

export function RemovePlugin({ plugin }: { plugin: PluginInfo }) {
  if (!plugin.market || !plugin.version || plugin.builtin) return null;
  return (
    <ChangeButton
      name={plugin.name}
      request={{ action: 'remove', id: plugin.id, market: plugin.market, version: plugin.version }}
    />
  );
}

function ChangeButton({
  request,
  name,
  url,
  previous,
  disabled,
}: {
  request: PluginChange;
  name: string;
  url?: string;
  previous?: string;
  disabled?: boolean;
}) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const change = useChangePlugin();
  const issues = change.error instanceof ApiRequestError ? change.error.issues : [];
  const incompatible = issues[0]?.code === 'plugin-incompatible';
  const inUse = issues[0]?.code === 'plugin-in-use';
  const remove = request.action === 'remove';
  const label = t(`screen.plugins.market.${request.action}`);
  const close = () => {
    if (!change.isPending) setOpen(false);
  };
  return (
    <>
      <Button
        variant={remove ? 'quiet' : 'primary'}
        className={remove ? 'text-w-fg-3' : 'ml-auto'}
        disabled={disabled}
        onClick={() => {
          change.reset();
          setOpen(true);
        }}
      >
        {remove ? <Icons.Trash2 size={14} /> : <Icons.Download size={14} />}
        {label}
      </Button>
      <Dialog
        open={open}
        onClose={close}
        title={t('screen.plugins.market.title', { name, action: label })}
        footer={incompatible || inUse ? <Button onClick={close}>{t('common.close')}</Button> : undefined}
        confirm={
          incompatible || inUse
            ? undefined
            : {
                label: change.isPending ? t('screen.plugins.market.pending') : label,
                danger: remove,
                disabled: change.isPending,
                onClick: () => change.mutate(request, { onSuccess: () => setOpen(false) }),
              }
        }
      >
        <div className="flex flex-col gap-3">
          <p className="font-medium">
            {name} · {previous && previous + ' → '}
            {request.version}
          </p>
          {url && <p className="w-mono break-all text-w-fg-3">{url}</p>}
          <p>{t(remove ? 'screen.plugins.market.keep' : 'screen.plugins.market.trust')}</p>
          {incompatible || inUse ? (
            <div role="alert" className="flex flex-col gap-2 border-t border-w-line pt-3">
              <p className="font-medium text-w-red">
                {t(incompatible ? 'screen.plugins.market.incompatible' : 'screen.plugins.market.inUse')}
              </p>
              <ul className="list-disc pl-5 text-w-fg-2">
                {issues.map((issue) => (
                  <li key={issue.message}>{issue.message}</li>
                ))}
              </ul>
              {incompatible && <p>{t('screen.plugins.market.reinstall')}</p>}
            </div>
          ) : (
            change.isError && <Alert>{errorText(t, change.error)}</Alert>
          )}
        </div>
      </Dialog>
    </>
  );
}
