import type { PluginIndex } from '../plugins/model';
import type { NodeChoice } from '../workflow';
import type { NodeType, NodeDefinition } from '@yes-chef/core/api';
import { PluginIcon } from '../plugins/PluginIcon';
import { type Tone, Icons } from '../ui';

/** Icon box type: node type and trigger (`trigger`) */
type IconKind = NodeType | 'trigger';

/**
 * Color per type. The icon box in the card and the display in the setting box are shown together. Triggers use
 * green, start nodes use blue
 */
const NODE_TONE: Record<IconKind, Tone> = {
  agent: 'violet',
  condition: 'amber',
  'user-input': 'blue',
  switch: 'amber',
  end: 'grey',
  plugin: 'sky',
  trigger: 'green',
};

const symbols = {
  agent: Icons.Bot,
  condition: Icons.GitFork,
  'user-input': Icons.MessageSquareText,
  switch: Icons.Split,
  end: Icons.FlagTriangleRight,
  trigger: Icons.Flag,
};

export function NodeIcon({
  node,
  start,
  plugins,
  tone,
  size = 28,
}: {
  node?: NodeDefinition | NodeChoice;
  start?: boolean;
  plugins?: PluginIndex;
  tone?: Tone;
  size?: number;
}) {
  const type = node?.type ?? 'trigger';
  const icon = Math.round(size * 0.57);
  const part = node?.type === 'plugin' ? plugins?.icon(node.use) : undefined;
  const Icon = start ? Icons.Funnel : type === 'plugin' ? undefined : symbols[type];
  return (
    <span
      className="yc-node-icon"
      data-tone={start ? 'blue' : (tone ?? NODE_TONE[type])}
      style={{ width: size, height: size }}
      aria-hidden="true"
    >
      {Icon ? <Icon size={icon} /> : <PluginIcon {...part} size={icon} />}
    </span>
  );
}
