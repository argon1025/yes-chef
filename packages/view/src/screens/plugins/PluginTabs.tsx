import type { PluginInfo } from '@yes-chef/core/api';
import { useState } from 'react';
import { useProfiles } from '../../api';
import { useT } from '../../i18n';
import { Icons } from '../../ui';
import { PartCards } from './PartCards';
import { Muted } from './parts';
import { ProfilePanel } from './ProfilePanel';
import { Tabs, type Tab } from './Tabs';

type TabName = 'nodes' | 'sources' | 'profiles';

export function PluginTabs({ plugin }: { plugin: PluginInfo }) {
  const t = useT();
  const profiles = useProfiles();
  const own = profiles.data?.filter((profile) => profile.plugin === plugin.id);
  const [chosen, setChosen] = useState<TabName>();
  const tabs: Tab<TabName>[] = [];
  if (plugin.nodes.length)
    tabs.push({ id: 'nodes', count: plugin.nodes.length, icon: Icons.Layers, label: t('screen.plugins.nodes') });
  if (plugin.sources.length)
    tabs.push({ id: 'sources', count: plugin.sources.length, icon: Icons.Server, label: t('screen.plugins.sources') });

  // Keep orphaned profiles accessible for deletion, even if the plugin no longer declares their type.
  if (plugin.profiles.length || own?.length) {
    const tab: Tab<TabName> = {
      id: 'profiles',
      count: own?.length,
      icon: Icons.Settings,
      label: t('screen.plugins.profiles'),
    };
    if (plugin.profiles.some((type) => type.details?.length)) tabs.unshift(tab);
    else tabs.push(tab);
  }

  const current = tabs.find(({ id }) => id === chosen)?.id ?? tabs[0]?.id;
  if (!current) {
    if (profiles.isPending) return null;
    return (
      <div className="py-6">
        <Muted>{t('screen.plugins.tabs.empty')}</Muted>
      </div>
    );
  }

  return (
    <Tabs<TabName>
      label={t('screen.plugins.tabs')}
      items={tabs}
      value={current}
      onChange={setChosen}
      panelClassName="py-5"
    >
      {current === 'profiles' ? (
        <ProfilePanel plugin={plugin} profiles={own} error={profiles.error} />
      ) : (
        <PartCards key={current} plugin={plugin} kind={current === 'nodes' ? 'node' : 'source'} />
      )}
    </Tabs>
  );
}
