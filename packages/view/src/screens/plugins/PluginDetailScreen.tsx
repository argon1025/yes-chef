import type { PluginInfo } from '@yes-chef/core/api';
import type { ReactNode } from 'react';
import { usePlugins } from '../../api';
import { useT } from '../../i18n';
import { PluginLogo } from './parts';
import { Link } from '../../router';
import { Badge, Screen, EmptyState, QueryStatus, Icons, usePopup } from '../../ui';
import { PluginTabs } from './PluginTabs';
import './cards.css';
import './detail.css';

interface PluginDetailScreenProps {
  /** Plugin ID (folder name) */
  id: string;
}

/**
 * Plugin details: metadata, then tabs for nodes, data sources, and profiles. Reads the cached plugin list
 * (`usePlugins`), so opening a plugin from the list needs no extra request.
 */
export function PluginDetailScreen({ id }: PluginDetailScreenProps) {
  const t = useT();
  const plugins = usePlugins();

  // If a list is already cached, it will still be displayed even if fetching fails
  if (plugins.data) {
    const plugin = plugins.data.find((item) => item.id === id);
    if (plugin) return <Detail plugin={plugin} />;
    return (
      <Frame>
        <EmptyState
          title={t('screen.plugins.notFound')}
          description={t('screen.plugins.notFoundBody', { id })}
          action={
            <Link to={{ name: 'plugins' }} className="w-btn">
              {t('nav.pluginList')}
            </Link>
          }
        />
      </Frame>
    );
  }
  return (
    <Frame>
      <QueryStatus query={plugins} title={t('screen.plugins.loadFailed')} />
    </Frame>
  );
}

function BackToPlugins() {
  const t = useT();
  return (
    <Link to={{ name: 'plugins' }} className="pg-back w-focus">
      <Icons.ArrowLeft size={15} />
      {t('nav.pluginList')}
    </Link>
  );
}

function Frame({ children }: { children: ReactNode }) {
  const t = useT();
  return (
    <Screen title={t('nav.plugins')} leading={<BackToPlugins />}>
      {children}
    </Screen>
  );
}

function Detail({ plugin }: { plugin: PluginInfo }) {
  const t = useT();
  return (
    <div className="w-scroll h-full overflow-y-auto">
      <div className="pg-detail">
        <header>
          <div className="mb-3 flex items-center justify-between gap-2">
            <BackToPlugins />
            <Meta plugin={plugin} />
          </div>
          <div className="pg-overview">
            <PluginLogo plugin={plugin} size={56} />
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                <h1 className="min-w-0 text-[24px] leading-8 font-[675] tracking-[-.035em] wrap-anywhere">
                  {plugin.name || plugin.id}
                </h1>
                {plugin.version && <span className="w-mono wrap-anywhere text-w-fg-3">{plugin.version}</span>}
                {plugin.builtin && <Badge>{t('screen.plugins.builtin')}</Badge>}
              </div>
              {plugin.description && (
                <p className="mt-1.5 leading-[21px] wrap-anywhere break-keep text-w-fg-2">{plugin.description}</p>
              )}
            </div>
          </div>
        </header>
        {plugin.error !== undefined ? <BrokenNotice error={t(plugin.error)} /> : <PluginTabs plugin={plugin} />}
      </div>
    </div>
  );
}

/** URL to open in a new window. Not null if it starts with http(s) */
function webUrl(value: string): string | null {
  try {
    const url = new URL(value);
    return url.protocol === 'http:' || url.protocol === 'https:' ? url.href : null;
  } catch {
    return null;
  }
}

/** Metadata read from `package.json`. Items with no values are omitted */
function Meta({ plugin }: { plugin: PluginInfo }) {
  const t = useT();
  const { container, trigger, open, panel } = usePopup('dialog');
  const label = t('screen.plugins.meta');
  const homepage = plugin.homepage ? webUrl(plugin.homepage) : null;

  const rows: [string, ReactNode][] = [];
  if (plugin.author) rows.push([t('screen.plugins.meta.author'), plugin.author]);
  if (plugin.license) {
    rows.push([t('screen.plugins.meta.license'), plugin.license]);
  }
  if (plugin.homepage) {
    rows.push([
      t('screen.plugins.meta.homepage'),
      homepage ? (
        <a
          href={homepage}
          // In Electron, the desktop should forward new window requests to the default browser
          target="_blank"
          rel="noreferrer"
          className="inline text-w-blue hover:underline"
        >
          {plugin.homepage} <Icons.ExternalLink size={12} className="inline" />
        </a>
      ) : (
        plugin.homepage
      ),
    ]);
  }

  if (!rows.length) return null;
  return (
    <div className="relative" {...container}>
      <button type="button" className="pg-info w-focus" {...trigger}>
        <Icons.Info size={14} /> {label}
      </button>
      {open && (
        <div {...panel} aria-label={label} className="pg-info-panel">
          <dl className="pg-meta">
            {rows.map(([key, value]) => (
              <div key={key}>
                <dt>{key}</dt>
                <dd>{value}</dd>
              </div>
            ))}
          </dl>
        </div>
      )}
    </div>
  );
}

/** Why a plugin failed to load. Replaces the tabs because its nodes and data sources are unknown */
function BrokenNotice({ error }: { error: string }) {
  const t = useT();
  return (
    <div
      role="alert"
      className="mt-5 flex flex-col items-center gap-2 rounded-w-lg border border-w-red/20 bg-w-red/3 px-6 py-9 text-center"
    >
      <Icons.TriangleAlert size={18} className="mb-1 text-w-red" />
      <p className="text-w-md font-semibold">{t('screen.plugins.error')}</p>
      <p className="w-mono max-w-lg break-words text-w-fg">{error}</p>
      <p className="w-hint max-w-md">{t('screen.plugins.errorHint')}</p>
    </div>
  );
}
