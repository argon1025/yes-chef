import './cards.css';
import type { PluginInfo, PluginMarket, ProfileInfo } from '@yes-chef/core/api';
import { useMarkets, usePlugins, useProfiles, useReloadPlugins } from '../../api';
import { errorText, useLanguage, useT } from '../../i18n';
import { RemovePlugin } from '../../plugins';
import { marketName, missingSecrets } from '../../plugins/model';
import { Link, navigate, type PluginStoreFilter } from '../../router';
import { Alert, Badge, Button, EmptyState, Screen, Spinner, QueryStatus, Icons } from '../../ui';
import { Market } from './Market';
import { PluginCard, PluginDetails } from './PluginCard';
import { groupProfiles } from './profiles';
import { Tabs } from './Tabs';

export function PluginListScreen({ store }: { store?: PluginStoreFilter }) {
  const t = useT();
  const plugins = usePlugins();
  const markets = useMarkets();
  const reload = useReloadPlugins();
  const active = store ? 'store' : 'local';
  const SettingsIcon = store ? Icons.Settings2 : Icons.Folder;
  return (
    <Screen
      leading={<Icons.Puzzle size={17} className="text-w-fg-3" />}
      title={t('nav.plugins')}
      actions={
        <>
          <Link className="w-btn w-btn-quiet" to={{ name: 'settings', section: 'plugins' }}>
            <SettingsIcon size={14} />
            {t(store ? 'screen.plugins.market.manage' : 'screen.plugins.folderSettings')}
          </Link>
          {!store && (
            <Button disabled={reload.isPending} onClick={() => reload.mutate()}>
              {reload.isPending ? (
                <Spinner size={14} label={t('screen.plugins.reloading')} />
              ) : (
                <Icons.RefreshCw size={14} />
              )}
              {t('screen.plugins.reload')}
            </Button>
          )}
        </>
      }
    >
      <Tabs
        label={t('nav.plugins')}
        items={[
          { id: 'local', label: t('screen.plugins.market.local'), icon: Icons.PackageCheck },
          { id: 'store', label: t('stores.title'), icon: Icons.Store },
        ]}
        value={active}
        onChange={(id) => {
          if (id !== active) navigate({ name: 'plugins', store: id === 'store' ? { ids: [] } : undefined });
        }}
        panelClassName="w-scroll min-h-0 flex-1 overflow-y-auto p-5"
      >
        {!store && markets.isError && <QueryStatus query={markets} title={t('screen.plugins.market.failed')} />}
        {!store && reload.isError && (
          <Alert className="pb-2">{t('screen.plugins.reloadFailed', { error: errorText(t, reload.error) })}</Alert>
        )}
        {store && !markets.data ? (
          <QueryStatus query={markets} title={t('screen.plugins.market.failed')} />
        ) : !plugins.data ? (
          <QueryStatus
            query={plugins}
            title={t(store ? 'screen.plugins.market.failed' : 'screen.plugins.loadFailed')}
          />
        ) : store && markets.data ? (
          <Market markets={markets.data} installed={plugins.data} filter={store} />
        ) : (
          <InstalledPlugins plugins={plugins.data} markets={markets.data ?? []} />
        )}
      </Tabs>
    </Screen>
  );
}

function InstalledPlugins({ plugins, markets }: { plugins: PluginInfo[]; markets: PluginMarket[] }) {
  const t = useT();
  const lang = useLanguage();
  const { data, isError } = useProfiles(plugins.some((p) => !p.error && p.profiles.length > 0));
  const byPlugin = data && Map.groupBy(data, (profile) => profile.plugin);
  const names = new Map(markets.map((m) => [m.id, marketName(m, lang)]));
  function source(plugin: PluginInfo) {
    if (plugin.builtin) return t('screen.plugins.builtin');
    if (plugin.market) return names.get(plugin.market) ?? t('screen.plugins.market.disconnected');
  }
  if (!plugins.length) return <EmptyState icon={<Icons.Puzzle size={20} />} title={t('screen.plugins.empty')} />;
  return (
    <ul aria-label={t('nav.plugins')} className="pg-tiles">
      {plugins.map((plugin) => (
        <PluginCard
          key={plugin.id}
          plugin={plugin}
          source={source(plugin)}
          status={
            <PluginStatus plugin={plugin} profiles={byPlugin && (byPlugin.get(plugin.id) ?? [])} failed={isError} />
          }
        >
          <RemovePlugin plugin={plugin} />
          <PluginDetails />
        </PluginCard>
      ))}
    </ul>
  );
}

/** A saved profile does not imply that the external connection was verified. */
function PluginStatus({ plugin, profiles, failed }: { plugin: PluginInfo; profiles?: ProfileInfo[]; failed: boolean }) {
  const t = useT();
  if (plugin.error) return <Badge tone="red">{t('market.broken')}</Badge>;
  if (!plugin.profiles.length) return <Badge tone="green">{t('profile.state.ready')}</Badge>;
  if (failed) return <Badge tone="amber">{t('profile.state.unknown')}</Badge>;
  if (!profiles) return <Badge>{t('common.loading')}</Badge>;
  const { types } = groupProfiles(plugin, profiles);
  if (!types.some((group) => group.profiles.length)) return <Badge tone="amber">{t('profile.state.setup')}</Badge>;
  const usable = types.some(({ type, profiles }) =>
    profiles.some((p) => !missingSecrets(type.schema, p.secrets).length),
  );
  if (!usable) return <Badge tone="amber">{t('profile.state.missing-secret')}</Badge>;
  return <Badge tone="blue">{t('profile.state.configured')}</Badge>;
}
