import type { ReactNode } from 'react';
import * as Icons from 'lucide-react';
import type { Tone } from './Badge';

export type NodeKind = keyof typeof nodeSymbols;
export const nodeSymbols = {
  trigger: Icons.Flag,
  start: Icons.Funnel,
  agent: Icons.Bot,
  compose: Icons.ListChecks,
  review: Icons.MessageSquareText,
  switch: Icons.Split,
  end: Icons.FlagTriangleRight,
  plugin: Icons.Puzzle,
};

const tones: Record<NodeKind, Tone> = {
  trigger: 'green',
  start: 'blue',
  agent: 'violet',
  compose: 'blue',
  review: 'teal',
  switch: 'amber',
  end: 'grey',
  plugin: 'sky',
};

/** Shared by the editable graph and the read-only workflow diagrams in replies. */
export function NodeBadge({
  kind,
  size = 28,
  tone,
  children,
}: {
  kind: NodeKind;
  size?: number;
  tone?: Tone;
  children?: ReactNode;
}) {
  const Icon = nodeSymbols[kind];
  return (
    <span
      className="yc-node-icon"
      data-tone={tone ?? tones[kind]}
      style={{ width: size, height: size }}
      aria-hidden="true"
    >
      {children ?? <Icon size={Math.round(size * 0.57)} />}
    </span>
  );
}
