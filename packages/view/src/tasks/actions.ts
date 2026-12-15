import type { Translate } from '../i18n';
import type { HumanAction as TaskAction, NodeType, TaskReasons, TaskRecord, TaskStatus } from '@yes-chef/core/api';

type StateMatch = TaskStatus | { [S in TaskStatus]: `${S}/${TaskReasons[S]}` }[TaskStatus];

const OFFERED: Record<TaskAction, readonly StateMatch[]> = {
  proceed: ['action-required/review'],
  resume: ['stopped/interrupted'],
  rerun: ['action-required/question', 'action-required/review', 'stopped'],
  interrupt: ['queued', 'running', 'waiting', 'action-required/approval'],
  close: ['queued', 'running', 'waiting', 'action-required', 'stopped'],
};

export function taskActions(task: Pick<TaskRecord, 'status' | 'reason'>): TaskAction[] {
  const matches = [task.status, `${task.status}/${task.reason}`];
  return (Object.keys(OFFERED) as TaskAction[]).filter((action) =>
    OFFERED[action].some((state) => matches.includes(state)),
  );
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
  if (task.status === 'finished') return { reason: 'finished' };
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
