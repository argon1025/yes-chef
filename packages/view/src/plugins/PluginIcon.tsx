import type { PluginInfo, PluginNodeInfo, PluginSourceInfo } from '@yes-chef/core/api';
import { useState } from 'react';
import { pluginIconUrl } from '../api/paths';
import { cx, Icons } from '../ui';

export interface PluginIconProps {
  plugin?: PluginInfo;
  /** Displays a separate icon specific to the node if one is defined */
  node?: PluginNodeInfo;
  /** Icon specific to the data source */
  source?: PluginSourceInfo;
  size?: number;
  /** Shows the icon in a box, which the image fills completely. Without an icon, the box holds the default one. */
  tile?: boolean;
  fallback?: Icons.LucideIcon;
  className?: string;
}

function iconSource({ plugin, node, source }: PluginIconProps) {
  if (!plugin) return null;
  if (node?.icon) return pluginIconUrl(plugin.id, { node: node.name });
  if (source?.icon) return pluginIconUrl(plugin.id, { source: source.name });
  return plugin.icon ? pluginIconUrl(plugin.id) : null;
}

/**
 * Icons for plugins, nodes, and data sources. Files added by plugins are displayed only as `<img>`. If no icon is
 * available or fails to load, a default icon (puzzle piece) is used. The decorative element placed next to the name
 * is not read.
 */
export function PluginIcon(props: PluginIconProps) {
  const { size = 16, tile = false, className, fallback: Fallback = Icons.Puzzle } = props;
  const src = iconSource(props);
  const [failed, setFailed] = useState<string | null>(null);
  // The corners of the box scale proportionally to the size. If the icon image's corners are smaller than the
  // box's, they are clipped to the box's corners
  const box = tile ? { borderRadius: Math.round(size / 4) } : undefined;

  if (src === null || failed === src) {
    if (!tile) {
      return <Fallback size={size} className={cx('shrink-0', className)} />;
    }
    return (
      <span
        className={cx('grid shrink-0 place-items-center border border-w-line bg-w-sunken text-w-fg-3', className)}
        style={{ ...box, width: size, height: size }}
      >
        <Fallback size={Math.round(size / 2)} />
      </span>
    );
  }
  return (
    <img
      src={src}
      alt=""
      width={size}
      height={size}
      draggable={false}
      className={cx('shrink-0', tile ? 'object-cover' : 'object-contain', className)}
      style={box}
      onError={() => setFailed(src)}
    />
  );
}
