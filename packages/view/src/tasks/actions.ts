import type { Translate } from '../i18n';
import type { HumanAction as TaskAction, NodeType, TaskRecord } from '@yes-chef/core/api';

export function taskActions({
  status,
  reason,
  current,
}: Pick<TaskRecord, 'status' | 'reason'> & Partial<Pick<TaskRecord, 'current'>>): TaskAction[] {
  switch (status) {
    case 'queued':
    case 'running':
      return ['interrupt', 'close'];
    case 'action-required':
      if (reason === 'approval') return ['interrupt', 'close'];
      if (current?.composition || current?.review) return ['close'];
      if (reason === 'review') return ['proceed', 'rerun', 'close'];
      return ['rerun', 'close'];
    case 'stopped':
      return reason === 'interrupted' ? ['resume', 'rerun', 'close'] : ['rerun', 'close'];
    case 'finished':
      return [];
  }
}

export function workflowDeletionBlock(t: Translate, tasks: readonly TaskRecord[] | undefined) {
  const count = tasks?.filter((task) => taskActions(task).includes('interrupt')).length;
  return count ? t('workflow.delete.blocked', { count }) : undefined;
}

export function resumeMode(current: TaskRecord['current']) {
  if (current && !current.done) {
    if (current.type === 'agent' && current.session !== undefined) return 'session';
    if (current.type === 'plugin' && current.use !== undefined && current.state !== undefined) return 'poll';
  }
  return 'restart';
}

type MessageBlock =
  | { reason: 'noSession' }
  | { reason: 'finished' }
  | { reason: 'queued' }
  | { reason: 'no-node' }
  | { reason: 'not-agent'; type: NodeType };

export function messageBlock(task: Pick<TaskRecord, 'status' | 'current' | 'reason'>): MessageBlock | null {
  if (task.status === 'finished' || task.current?.done) return { reason: 'finished' };
  if (task.status === 'queued') return { reason: 'queued' };
  if (!task.current) return { reason: 'no-node' };
  if (task.current.type !== 'agent') {
    return { reason: 'not-agent', type: task.current.type };
  }
  if (
    (task.status === 'stopped' || (task.status === 'action-required' && task.reason !== 'approval')) &&
    !task.current.session
  )
    return { reason: 'noSession' };
  return null;
}

export function blockText(t: Translate, block: MessageBlock) {
  if (block.reason === 'not-agent') return t('task.cannotMessage.notAgent', { type: t(`nodeType.${block.type}`) });
  return t(`task.cannotMessage.${block.reason === 'no-node' ? 'noNode' : block.reason}`);
}
