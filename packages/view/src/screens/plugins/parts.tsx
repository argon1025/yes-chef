import type { PluginInfo } from '@yes-chef/core/api';
import type { ReactNode } from 'react';
import { useT } from '../../i18n';
import { profileTypeOf } from '../../plugins/model';

/** A fuzzy line displayed when nothing needs to be shown. */
export function Muted({ children }: { children: ReactNode }) {
  return <p className="text-w-fg-3">{children}</p>;
}

/**
 * The name of the plugin profile type used by nodes or data sources. If the plugin does not declare the type, state
 * that.
 */
export function ProfileTypeName({ plugin, name }: { plugin: PluginInfo; name: string | undefined }) {
  const t = useT();
  if (name === undefined) return t('screen.plugins.item.noProfile');
  const type = profileTypeOf(plugin, name);
  if (!type) return t('screen.plugins.item.unknownProfile', { name });
  return type.title || name;
}
