import { useId, useState } from 'react';
import type { PluginMarket, MarketChange } from '@yes-chef/core/api';
import { useChangeMarket, useMarketSettings } from '../../api';
import { errorText, useLanguage, useT } from '../../i18n';
import { Alert, Badge, Button, CopyButton, Icons, Input, Menu, QueryStatus } from '../../ui';
import { Dialog } from '../../ui/Dialog';
import { marketName } from '../../plugins/model';
import { Section } from './parts';

type Selection = { action: 'add' } | { action: 'rename' | 'remove'; market: PluginMarket };

export function MarketSection() {
  const t = useT();
  const lang = useLanguage();
  const settings = useMarketSettings();
  const [selection, setSelection] = useState<Selection>();
  const data = settings.data;
  const sources = data ? [...data.defaults, ...(data.custom ?? [])] : [];
  return (
    <Section title={t('stores.title')} icon={<Icons.Store />}>
      {!data ? (
        <QueryStatus query={settings} layout="inline" />
      ) : (
        <>
          {sources.length > 0 && (
            <div className="w-full divide-y divide-w-line rounded-w-md border border-w-line bg-w-sunken px-3">
              {sources.map((market) => {
                const name = marketName(market, lang);
                return (
                  <div key={market.id} className="flex items-center justify-between gap-3 py-2.5">
                    <div className="min-w-0 flex-1">
                      <p className="font-medium wrap-anywhere">{name}</p>
                      <p className="mt-1 text-w-sm wrap-anywhere text-w-fg-3">{market.url}</p>
                    </div>
                    <CopyButton text={market.url} label={t('stores.copy', { name })} />
                    {data.defaults.includes(market) ? (
                      <Badge className="shrink-0">{t(data.custom ? 'stores.default' : 'stores.managed')}</Badge>
                    ) : (
                      <Menu
                        label={t('stores.manage', { name })}
                        icon={<Icons.Ellipsis />}
                        align="end"
                        items={[
                          {
                            label: t('stores.rename'),
                            icon: <Icons.Pencil />,
                            onSelect: () => setSelection({ action: 'rename', market }),
                          },
                          {
                            label: t('action.delete'),
                            icon: <Icons.Trash2 />,
                            danger: true,
                            onSelect: () => setSelection({ action: 'remove', market }),
                          },
                        ]}
                      />
                    )}
                  </div>
                );
              })}
            </div>
          )}
          {data.custom === null ? (
            <p className="w-hint">{t('stores.override')}</p>
          ) : (
            <Button onClick={() => setSelection({ action: 'add' })}>
              <Icons.Plus size={14} />
              {t('stores.add')}
            </Button>
          )}
          {selection && <StoreDialog selection={selection} close={() => setSelection(undefined)} />}
        </>
      )}
    </Section>
  );
}

function StoreDialog({ selection, close }: { selection: Selection; close: () => void }) {
  const t = useT();
  const form = useId();
  const removing = selection.action === 'remove';
  const [name, setName] = useState(selection.action === 'add' ? '' : selection.market.name);
  const [url, setUrl] = useState('');
  const change = useChangeMarket();
  const pending = change.isPending;
  const disabled = pending || (!removing && !name.trim()) || (selection.action === 'add' && !url.trim());

  function request(): MarketChange {
    switch (selection.action) {
      case 'add':
        return { action: 'add', name: name.trim(), url: url.trim() };
      case 'rename':
        return { action: 'rename', id: selection.market.id, name: name.trim() };
      case 'remove':
        return { action: 'remove', id: selection.market.id };
    }
  }
  const confirm = { add: 'stores.verify', rename: 'action.save', remove: 'action.delete' } as const;
  return (
    <Dialog
      open
      onClose={() => {
        if (!pending) close();
      }}
      title={t(`stores.${selection.action}`)}
      confirm={{ label: t(pending ? 'stores.pending' : confirm[selection.action]), danger: removing, disabled, form }}
    >
      <form
        id={form}
        className="flex flex-col gap-4"
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          if (!disabled) change.mutate(request(), { onSuccess: close });
        }}
      >
        {removing ? (
          <p className="font-medium wrap-anywhere">{name}</p>
        ) : (
          <Input
            label={t('stores.name')}
            value={name}
            disabled={pending}
            onChange={(event) => {
              setName(event.target.value);
              change.reset();
            }}
          />
        )}
        {selection.action === 'add' ? (
          <Input
            label={t('stores.url')}
            placeholder="https://example.org/team/plugins.git"
            value={url}
            autoComplete="off"
            spellCheck={false}
            hint={t('stores.git')}
            disabled={pending}
            onChange={(event) => {
              setUrl(event.target.value);
              change.reset();
            }}
          />
        ) : (
          <p className="w-mono break-all text-w-fg-3">{selection.market.url}</p>
        )}
        {removing && <p>{t('stores.keep')}</p>}
        {change.isError && <Alert>{errorText(t, change.error)}</Alert>}
      </form>
    </Dialog>
  );
}
