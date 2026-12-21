import type { TaskReason, TaskRecord } from '@yes-chef/core/api';
import type { ComponentType } from 'react';
import { displayReason } from '../status';
import { Icons } from '../ui';

export const REASON_ICON: Record<TaskReason, ComponentType<Icons.LucideProps>> = {
  question: Icons.MessageSquare,
  approval: Icons.ShieldCheck,
  review: Icons.CircleCheck,
  error: Icons.TriangleAlert,
  undeclared: Icons.TriangleAlert,
  interrupted: Icons.Pause,
  done: Icons.CircleCheck,
  closed: Icons.Square,
  failed: Icons.CircleX,
};

export function TaskStateIcon({ task }: { task: TaskRecord }) {
  if (task.status === 'running') return <Icons.LoaderCircle size={14} className="w-spin" />;
  const reason = displayReason(task);
  const Icon = reason ? REASON_ICON[reason] : Icons.Clock;
  return <Icon size={14} />;
}
