import type { PluginIndex } from '../plugins/model';
import { referencePath, type NodeChoice, type ReferencePart } from '../workflow';
import type { NodeType, NodeDefinition } from '@yes-chef/core/api';
import { PluginIcon } from '../plugins/PluginIcon';
import { AgentIcon, type Tone, Icons } from '../ui';

/** Icon box type: node type and trigger (`trigger`) */
type IconKind = NodeType | 'trigger';

/**
 * Color per type. The icon box in the card and the display in the setting box are shown together. Triggers use
 * green, start nodes use blue
 */
const NODE_TONE: Record<IconKind, Tone> = {
  agent: 'violet',
  compose: 'blue',
  review: 'teal',
  switch: 'amber',
  end: 'grey',
  plugin: 'sky',
  trigger: 'green',
};

const symbols = {
  agent: Icons.Bot,
  compose: Icons.ListChecks,
  review: Icons.MessageSquareText,
  switch: Icons.Split,
  end: Icons.FlagTriangleRight,
  trigger: Icons.Flag,
};

export function ReferenceLabel({ part, className }: { part: ReferencePart; className?: string }) {
  const { origin } = part;
  const Icon = !origin ? Icons.Braces : origin === 'plugin' ? Icons.Puzzle : symbols[origin];
  const path = referencePath(part);
  // Short paths fit on their own line in a card even with full-width characters.
  return (
    <span className={className} data-short={path.length <= 17 || undefined}>
      {'{'}
      <Icon size={14} strokeWidth={2.1} className="mx-0.5 inline align-[-2px]" aria-hidden="true" />
      {path}
      {'}'}
    </span>
  );
}

export function NodeIcon({
  node,
  start,
  plugins,
  source,
  tone,
  size = 28,
}: {
  node?: NodeDefinition | NodeChoice;
  start?: boolean;
  plugins?: PluginIndex;
  source?: string;
  tone?: Tone;
  size?: number;
}) {
  const type = node?.type ?? 'trigger';
  const icon = Math.round(size * 0.57);
  const part = node?.type === 'plugin' ? plugins?.icon(node.use) : undefined;
  const trigger = source ? plugins?.source(source) : null;
  const Icon = start ? Icons.Funnel : type === 'plugin' ? undefined : symbols[type];
  return (
    <span
      className="yc-node-icon"
      data-tone={start ? 'blue' : (tone ?? NODE_TONE[type])}
      style={{ width: size, height: size }}
      aria-hidden="true"
    >
      {trigger ? (
        <PluginIcon {...trigger} size={icon} fallback={Icons.Flag} />
      ) : !start && node?.type === 'agent' && 'agent' in node ? (
        <AgentIcon agent={node.agent} size={icon} />
      ) : Icon ? (
        <Icon size={icon} />
      ) : (
        <PluginIcon {...part} size={icon} />
      )}
    </span>
  );
}
