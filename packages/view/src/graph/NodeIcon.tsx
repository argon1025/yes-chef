import type { PluginIndex } from '../plugins/model';
import { referencePath, type NodeChoice, type ReferencePart } from '../workflow';
import type { NodeDefinition } from '@yes-chef/core/api';
import { PluginIcon } from '../plugins/PluginIcon';
import { AgentIcon, type Tone, Icons, NodeBadge, nodeSymbols } from '../ui';

export function ReferenceLabel({ part, className }: { part: ReferencePart; className?: string }) {
  const { origin } = part;
  const Icon = origin ? nodeSymbols[origin] : Icons.Braces;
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
  return (
    <NodeBadge kind={start ? 'start' : type} tone={start ? undefined : tone} size={size}>
      {trigger ? (
        <PluginIcon {...trigger} size={icon} fallback={Icons.Flag} />
      ) : !start && node?.type === 'agent' && 'agent' in node ? (
        <AgentIcon agent={node.agent} size={icon} />
      ) : !start && type === 'plugin' ? (
        <PluginIcon {...part} size={icon} />
      ) : null}
    </NodeBadge>
  );
}
