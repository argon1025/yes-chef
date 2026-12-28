import type { MarketPlugin, PluginInfo } from '@yes-chef/core/api';
import type { ReactNode } from 'react';
import { pluginIconUrl } from '../../api/paths';
import { PluginIcon } from '../../plugins/PluginIcon';
import { useT } from '../../i18n';
import { profileTypeOf } from '../../plugins/model';

export function PluginLogo({ plugin, size }: { plugin: PluginInfo | MarketPlugin; size: number }) {
  const local = 'builtin' in plugin;
  const image = local
    ? plugin.icon
      ? pluginIconUrl(plugin.id)
      : undefined
    : 'data:image/svg+xml;base64,' + plugin.icon;
  return (
    <>
      <span className="pg-logo">
        {local ? (
          <PluginIcon plugin={plugin} size={size} tile />
        ) : (
          <img src={image} alt="" width={size} height={size} draggable={false} className="rounded-w-md" />
        )}
      </span>
      {image && <img className="pg-glow" src={image} alt="" draggable={false} aria-hidden="true" />}
    </>
  );
}

export function Muted({ children }: { children: ReactNode }) {
  return <p className="text-w-fg-3">{children}</p>;
}

/**
 * The name of the plugin profile type used by nodes or data sources. If the plugin does not declare the type, state
 * that.
 */
export function ProfileTypeName({ plugin, name }: { plugin: PluginInfo; name: string }) {
  const t = useT();
  const type = profileTypeOf(plugin, name);
  if (!type) return t('screen.plugins.item.unknownProfile', { name });
  return type.title || name;
}
