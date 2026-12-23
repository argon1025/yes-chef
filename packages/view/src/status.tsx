import type { ChatStatus, TaskReason, TaskRecord, TaskStatus, CurrentRun } from '@yes-chef/core/api';
import { useT, type Translate } from './i18n';
import { Badge, type Tone } from './ui';

export const STATUS_TONE: Record<TaskStatus, Tone> = {
  queued: 'grey',
  running: 'blue',
  'action-required': 'amber',
  stopped: 'grey',
  finished: 'green',
};

export const REASON_TONE: Record<TaskReason, Tone> = {
  question: 'amber',
  approval: 'amber',
  review: 'amber',
  error: 'red',
  undeclared: 'red',
  interrupted: 'grey',
  done: 'green',
  closed: 'grey',
  failed: 'red',
};

export const CHAT_STATUS_TONE: Record<ChatStatus, Tone> = {
  idle: 'grey',
  running: STATUS_TONE.running,
  approval: REASON_TONE.approval,
};

interface TaskStateLike {
  status: TaskStatus;
  reason?: TaskReason;
  current?: CurrentRun | null;
}

export function stateTone({ status, reason }: TaskStateLike): Tone {
  return reason ? REASON_TONE[reason] : STATUS_TONE[status];
}

export function displayReason(task: TaskStateLike) {
  return task.reason === 'approval' && task.current?.approval?.questions ? 'question' : task.reason;
}

export function stateDetail(t: Translate, { statusMemo, error }: Pick<TaskRecord, 'statusMemo' | 'error'>) {
  return statusMemo || (error && t(error));
}

export function stateLabel(t: Translate, task: TaskStateLike) {
  const { status } = task;
  const reason = displayReason(task);
  if (reason === 'interrupted') return t('reason.interrupted');
  const name = t(`status.${status}`);
  return reason ? `${name} · ${t(`reason.${reason}`)}` : name;
}

export function stateCaption(t: Translate, task: TaskStateLike) {
  if (task.reason === 'question' && task.current?.review) return t('review.title');
  if (task.reason === 'question' && task.current?.composition) return t('compose.title');
  const reason = displayReason(task);
  if (reason === 'question' || reason === 'approval' || reason === 'review') return t(`tasks.label.${reason}`);
  if (reason === 'error' || reason === 'undeclared') return t(`reason.${reason}`);
  return stateLabel(t, task);
}

export const isBusy = (status: ChatStatus) => status !== 'idle';

export function StatusBadge(task: TaskStateLike) {
  const t = useT();
  return (
    <Badge data-status={task.status} data-reason={task.reason} tone={stateTone(task)}>
      <i className="w-dot" data-pulse={task.status === 'running' ? '' : undefined} />
      {stateLabel(t, task)}
    </Badge>
  );
}
