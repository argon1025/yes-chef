import './cards.css';
import type { PluginInfo, ProfileInfo } from '@yes-chef/core/api';
import { Market, RemovePlugin } from './Market';
import { useId, useState } from 'react';
import { useMarkets, usePlugins, useProfiles, useReloadPlugins } from '../../api';
import { errorText, useLanguage, useT } from '../../i18n';
import { PluginIcon } from '../../plugins/PluginIcon';
import { missingSecrets } from '../../plugins/model';
import { groupProfiles } from './profiles';
import { Link } from '../../router';
import { Alert, Badge, Button, EmptyState, Screen, Spinner, QueryStatus, Icons } from '../../ui';

/**
 * Plugin list: Shows cards displaying built-in plugins and user-added plugins, along with reasons for unreadable
 * plugins. Re-loading plugins re-reads the plugin folder. The folder path is available in the settings screen. The
 * list order follows the workflow engine's sequence (built-in plugins first, followed by ID order for others).
 */
export function PluginListScreen() {
  const t = useT();
  const lang = useLanguage();
  const plugins = usePlugins();
  const markets = useMarkets();
  const [choice, setChoice] = useState('');
  const market = markets.data?.find((m) => m.id === choice);
  const tabs = [
    { id: '', name: t('screen.plugins.market.local') },
    ...(markets.data ?? []).map((m) => ({ id: m.id, name: lang === 'en' && m.nameEn ? m.nameEn : m.name })),
  ];
  const panel = useId();
  const reload = useReloadPlugins();
  const { data, isError } = useProfiles(
    plugins.data?.some((p) => p.error === undefined && p.profiles.length > 0) ?? false,
  );

  const byPlugin = data && Map.groupBy(data, (profile) => profile.plugin);
  return (
    <Screen
      leading={<Icons.Puzzle size={17} className="text-w-fg-3" />}
      title={t('nav.plugins')}
      actions={
        !market && (
          <>
            <Link className="w-btn w-btn-quiet" to={{ name: 'settings', section: 'plugins' }}>
              <Icons.Folder size={14} />
              {t('screen.plugins.folderSettings')}
            </Link>
            <Button disabled={reload.isPending} onClick={() => reload.mutate()}>
              {reload.isPending ? (
                <Spinner size={14} label={t('screen.plugins.reloading')} />
              ) : (
                <Icons.RefreshCw size={14} />
              )}
              {t('screen.plugins.reload')}
            </Button>
          </>
        )
      }
    >
      <div
        role="tablist"
        aria-label={t('nav.plugins')}
        className="flex shrink-0 gap-4 overflow-x-auto border-b border-w-line px-5"
      >
        {tabs.map(({ id, name }, i) => {
          const selected = id === (market?.id ?? '');
          const Icon = id ? Icons.Store : Icons.PackageCheck;
          return (
            <button
              type="button"
              role="tab"
              key={id}
              id={panel + i}
              aria-selected={selected}
              aria-controls={selected ? panel : undefined}
              className="w-focus flex h-10 shrink-0 items-center gap-1.5 border-b-2 border-transparent px-1 font-medium text-w-fg-3 hover:text-w-fg aria-selected:border-w-fg aria-selected:text-w-fg"
              tabIndex={selected ? 0 : -1}
              onClick={() => setChoice(id)}
              onKeyDown={(e) => {
                if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
                e.preventDefault();
                const next = (i + tabs.length + (e.key === 'ArrowRight' ? 1 : -1)) % tabs.length;
                document.getElementById(panel + next)?.focus();
                setChoice(tabs[next]!.id);
              }}
            >
              <Icon size={15} />
              {name}
            </button>
          );
        })}
      </div>
      <div
        id={panel}
        role="tabpanel"
        aria-labelledby={panel + tabs.findIndex((tab) => tab.id === (market?.id ?? ''))}
        className="w-scroll min-h-0 flex-1 overflow-y-auto p-5"
      >
        {market ? (
          <Market key={market.id} market={market} installed={plugins.data ?? []} />
        ) : (
          <>
            {markets.isError && <QueryStatus query={markets} title={t('screen.plugins.market.failed')} />}
            {reload.isError ? (
              <Alert className="pb-2">{t('screen.plugins.reloadFailed', { error: errorText(t, reload.error) })}</Alert>
            ) : null}
            {plugins.data ? (
              plugins.data.length === 0 ? (
                <EmptyState icon={<Icons.Puzzle size={20} />} title={t('screen.plugins.empty')} />
              ) : (
                <ul
                  aria-label={t('nav.plugins')}
                  className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,292px),1fr))] gap-4"
                >
                  {plugins.data.map((plugin) => (
                    <li key={plugin.id} className="flex min-w-0 flex-col">
                      <PluginCard
                        plugin={plugin}
                        profiles={byPlugin && (byPlugin.get(plugin.id) ?? [])}
                        failed={isError}
                      />
                      {plugin.market && (
                        <div className="mt-1 flex items-center justify-between gap-2 px-1 text-w-sm text-w-fg-3">
                          <span className="truncate">
                            {tabs.find((tab) => tab.id === plugin.market)?.name ??
                              t('screen.plugins.market.disconnected')}
                          </span>
                          <RemovePlugin plugin={plugin} />
                        </div>
                      )}
                    </li>
                  ))}
                </ul>
              )
            ) : (
              <QueryStatus query={plugins} title={t('screen.plugins.loadFailed')} />
            )}
          </>
        )}
      </div>
    </Screen>
  );
}

type CardProps = { plugin: PluginInfo; profiles?: ProfileInfo[]; failed: boolean };
function PluginCard({ plugin, ...state }: CardProps) {
  const t = useT();
  const description = plugin.description;
  const broken = plugin.error !== undefined;
  // The link name reads only the plugin name, while the display and description use the description. The version
  // appears directly below the name.
  const id = useId();
  const badges = plugin.builtin || broken;
  const detail = broken || !!description;
  const describedBy = [!broken && id + '-status', badges && `${id}-badges`, detail && `${id}-detail`]
    .filter(Boolean)
    .join(' ');

  return (
    <Link
      to={{ name: 'plugin', id: plugin.id }}
      className="pg-card group gap-3 rounded-w-lg p-4 shadow-(--w-shadow-sm) transition hover:-translate-y-0.5 hover:shadow-(--w-shadow-card)"
      aria-labelledby={`${id}-name`}
      aria-describedby={describedBy || undefined}
    >
      <span className="flex items-center gap-3">
        <PluginIcon plugin={plugin} size={40} tile />
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span id={`${id}-name`} className="truncate text-w-lg font-semibold" title={plugin.name || plugin.id}>
            {plugin.name || plugin.id}
          </span>
          {plugin.version ? <span className="w-mono truncate text-w-fg-3">{plugin.version}</span> : null}
        </span>
        {badges ? (
          <span id={`${id}-badges`} className="flex max-w-[45%] flex-wrap justify-end gap-1.5 text-w-sm text-w-fg-3">
            {plugin.builtin ? <span>{t('screen.plugins.builtin')}</span> : null}
            {broken ? (
              <Badge tone="red">
                <Icons.TriangleAlert size={12} />
                {t('screen.plugins.broken')}
              </Badge>
            ) : null}
          </span>
        ) : null}
      </span>
      {detail && (
        <span
          id={`${id}-detail`}
          className={
            broken ? 'line-clamp-3 break-words text-w-fg-2' : 'line-clamp-2 break-words break-keep text-w-fg-2'
          }
        >
          {plugin.error ? t(plugin.error) : description}
        </span>
      )}
      {!broken ? (
        <span
          id={id + '-status'}
          className="mt-auto flex flex-wrap items-center justify-between gap-2 border-t border-w-line pt-3"
        >
          <ProfileStatus plugin={plugin} {...state} />
          <span className="inline-flex items-center gap-1 text-w-sm text-w-fg-2">
            {t('screen.plugins.details')}{' '}
            <Icons.ArrowRight size={13} className="transition-transform group-hover:translate-x-0.5" />
          </span>
        </span>
      ) : null}
    </Link>
  );
}

/** Separates profile saving from actual connection verification. Verification does not trigger automatically. */
function ProfileStatus({ plugin, profiles, failed }: CardProps) {
  const t = useT();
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
