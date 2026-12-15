import type { PluginInfo } from '@yes-chef/core/api';
import { useId, useState, type KeyboardEvent } from 'react';
import { useProfiles } from '../../api';
import { useT } from '../../i18n';
import { cx, Icons } from '../../ui';
import { PartCards } from './PartCards';
import { Muted } from './parts';
import { ProfilePanel } from './ProfilePanel';

type TabName = keyof typeof TAB_ICONS;

const TAB_ICONS = { nodes: Icons.Layers, sources: Icons.Server, profiles: Icons.Settings };

type Tab = { name: TabName; count?: number };

/**
 * Keep the profile tab while saved profiles exist, even if the plugin no longer declares their type, so that users
 * can delete them.
 */
function pluginTabs(plugin: PluginInfo, count?: number): Tab[] {
  const tabs: Tab[] = [];
  for (const name of ['nodes', 'sources'] as const) {
    if (plugin[name].length) tabs.push({ name, count: plugin[name].length });
  }
  if (plugin.profiles.length || count) {
    const tab: Tab = { name: 'profiles', count };
    if (plugin.profiles.some((type) => type.details?.length)) tabs.unshift(tab);
    else tabs.push(tab);
  }
  return tabs;
}

const TAB =
  'inline-flex h-9 -mb-px items-center gap-1.5 border-b-2 px-2 text-w-base font-medium transition-colors w-focus';

/**
 * Under metadata, the tabs: Node, Data Source, Plugin Settings Profile. Initially, the first tab is displayed, and
 * the selected tab is remembered only within this screen. Use left and right arrow keys to navigate between tabs.
 */
export function PluginTabs({ plugin }: { plugin: PluginInfo }) {
  const t = useT();
  const profiles = useProfiles();
  const own = profiles.data?.filter((profile) => profile.plugin === plugin.id);
  const tabs = pluginTabs(plugin, own?.length);
  const [chosen, setChosen] = useState<TabName | null>(null);
  const base = useId();
  const tabId = (name: TabName) => `${base}-${name}`;
  // When the selected tab is removed (e.g., when the last plugin profile for an unknown type is deleted), the
  // first tab is shown.
  const current = tabs.find((tab) => tab.name === chosen) ?? tabs[0];

  if (!current) {
    // Plugins that only have plugin profiles for unknown types will create a tab after receiving a plugin profile.
    if (profiles.isPending) return null;
    return (
      <div className="py-6">
        <Muted>{t('screen.plugins.tabs.empty')}</Muted>
      </div>
    );
  }

  const onTabKey = (event: KeyboardEvent) => {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
    event.preventDefault();
    const step = event.key === 'ArrowRight' ? 1 : -1;
    const index = tabs.indexOf(current);
    const next = tabs[(index + step + tabs.length) % tabs.length]!;
    setChosen(next.name);
    document.getElementById(tabId(next.name))?.focus();
  };

  return (
    <div className="flex flex-col">
      <div
        role="tablist"
        aria-label={t('screen.plugins.tabs')}
        className="flex gap-1 border-b border-w-line"
        onKeyDown={onTabKey}
      >
        {tabs.map((tab) => {
          const selected = tab === current;
          const Icon = TAB_ICONS[tab.name];
          return (
            <button
              key={tab.name}
              type="button"
              role="tab"
              id={tabId(tab.name)}
              className={cx(
                TAB,
                selected ? 'border-w-fg text-w-fg' : 'border-transparent text-w-fg-3 hover:text-w-fg-2',
              )}
              aria-selected={selected}
              aria-controls={selected ? `${tabId(tab.name)}-panel` : undefined}
              tabIndex={selected ? 0 : -1}
              onClick={() => setChosen(tab.name)}
            >
              <Icon size={14} />
              {t(`screen.plugins.${tab.name}`)}
              {tab.count !== undefined && (
                <>
                  {' '}
                  <span className="text-w-fg-3 tabular-nums">{tab.count}</span>
                </>
              )}
            </button>
          );
        })}
      </div>
      <div role="tabpanel" id={`${tabId(current.name)}-panel`} aria-labelledby={tabId(current.name)} className="py-5">
        {current.name === 'profiles' ? (
          <ProfilePanel plugin={plugin} profiles={own} error={profiles.error} />
        ) : (
          <PartCards
            // When switching between Node and Data Source tabs, previously opened cards are forgotten.
            key={current.name}
            plugin={plugin}
            kind={current.name === 'nodes' ? 'node' : 'source'}
          />
        )}
      </div>
    </div>
  );
}
