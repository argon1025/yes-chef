import type { PluginInfo } from '@yes-chef/core/api';
import type { ReactNode } from 'react';
import { usePlugins } from '../../api';
import { useT } from '../../i18n';
import { PluginIcon } from '../../plugins/PluginIcon';
import { Link } from '../../router';
import { Badge, Screen, EmptyState, QueryStatus, Icons } from '../../ui';
import { PluginTabs } from './PluginTabs';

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
      <Frame title={id}>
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
    <Frame title={id}>
      <QueryStatus query={plugins} title={t('screen.plugins.loadFailed')} />
    </Frame>
  );
}

function Frame({ title, plugin, children }: { title: string; plugin?: PluginInfo; children: ReactNode }) {
  const t = useT();
  const label = t('nav.pluginList');
  return (
    <Screen
      title={title}
      leading={
        <>
          <Link
            to={{ name: 'plugins' }}
            className="w-btn w-btn-quiet w-btn-icon -ml-1.5"
            aria-label={label}
            title={label}
          >
            <Icons.ChevronLeft />
          </Link>
          {plugin && <PluginIcon plugin={plugin} size={24} tile />}
        </>
      }
      trailing={
        <>
          {plugin?.version && <span className="w-mono shrink-0 text-w-fg-3">{plugin.version}</span>}
          {plugin?.builtin && <Badge>{t('screen.plugins.builtin')}</Badge>}
        </>
      }
    >
      {children}
    </Screen>
  );
}
function Detail({ plugin }: { plugin: PluginInfo }) {
  const t = useT();
  return (
    <Frame title={plugin.name || plugin.id} plugin={plugin}>
      <div className="w-scroll min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto w-full max-w-3xl px-6 pb-6">
          <Meta plugin={plugin} />
          {plugin.error !== undefined ? <BrokenNotice error={t(plugin.error)} /> : <PluginTabs plugin={plugin} />}
        </div>
      </div>
    </Frame>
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
  const description = plugin.description;
  const homepage = plugin.homepage ? webUrl(plugin.homepage) : null;

  const rows: [string, ReactNode][] = [
    [
      t('screen.plugins.meta.id'),
      <code className="w-mono" key="id">
        {plugin.id}
      </code>,
    ],
  ];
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
          className="text-w-blue hover:underline"
        >
          {plugin.homepage}
        </a>
      ) : (
        plugin.homepage
      ),
    ]);
  }

  return (
    <div className="flex flex-col gap-3 py-6">
      {description ? <p className="[overflow-wrap:anywhere] break-keep text-w-fg-2">{description}</p> : null}
      <dl aria-label={t('screen.plugins.meta')} className="grid grid-cols-[max-content_1fr] gap-x-6 gap-y-1.5">
        {rows.map(([label, value]) => (
          <div key={label} className="contents">
            <dt className="text-w-fg-3">{label}</dt>
            <dd className="min-w-0 break-all">{value}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

/** Why a plugin failed to load. Replaces the tabs because its nodes and data sources are unknown */
function BrokenNotice({ error }: { error: string }) {
  const t = useT();
  return (
    <div role="alert" className="flex flex-col items-center gap-2 border-t border-w-line px-6 py-10 text-center">
      <Icons.TriangleAlert size={18} className="mb-1 text-w-red" />
      <p className="text-w-md font-semibold">{t('screen.plugins.error')}</p>
      <p className="w-mono max-w-lg break-words text-w-fg">{error}</p>
      <p className="w-hint max-w-md">{t('screen.plugins.errorHint')}</p>
    </div>
  );
}
