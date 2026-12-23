import { memo } from 'react';
import { ActionNote, ActivityGroup, AgentEventRow, InputLine, Note, More, UserRow } from '../../conversation/Timeline';
import type { EventOf } from '../../conversation';
import { taskTriggerText } from '../../tasks/model';
import { useT } from '../../i18n';
import { StatusBadge, stateDetail } from '../../status';
import { type Tone, Icons } from '../../ui';
import type { HistoryItem } from './steps';

const NODE_END_TONE: Record<EventOf<'node-end'>['status'], Tone> = { done: 'green', failed: 'red', cancelled: 'grey' };

export const TaskRow = memo(function TaskRow({ event, changes }: HistoryItem) {
  const t = useT();
  const { at } = event;
  switch (event.kind) {
    case 'task-created':
      return <Note at={at}>{t('task.created', { trigger: taskTriggerText(event.trigger, t) })}</Note>;
    case 'prompt':
      return <InputLine event={event} />;
    case 'human':
      return <ActionNote at={event.at}>{t(`action.${event.action}`)}</ActionNote>;
    case 'user':
      return <UserRow event={event} />;
    case 'declared':
      return <Note at={at}>{t(`task.declared.${event.state}`)}</Note>;
    case 'declare-rejected':
      return (
        <Note at={at} tone="orange" error={t(event.error)}>
          {t('task.declareRejected')}
        </Note>
      );
    case 'stop-blocked':
      return (
        <Note at={at} tone="orange">
          {t('task.stopBlocked', { count: event.count })}
        </Note>
      );
    case 'plugin-wait': {
      const state = <More label={t('task.pluginState')} value={event.state} />;
      return (
        <Note at={at} more={state}>
          {t('task.pluginWait', { seconds: event.intervalSeconds })}
        </Note>
      );
    }
    case 'plugin-end':
      return (
        <Note at={at} tone={event.ok ? 'green' : 'red'} error={event.error && t(event.error)}>
          {t(event.ok ? 'task.pluginDone' : 'task.pluginFailed')}
        </Note>
      );
    case 'notify': {
      const message = (
        <p className="mt-0.5 text-w-base wrap-anywhere text-w-fg-2">
          <strong>{event.title}</strong> {event.body}
        </p>
      );
      return (
        <Note at={at} icon={<Icons.Bell size={12} />} more={message}>
          {t('task.notify')}
        </Note>
      );
    }
    case 'title':
      return (
        <Note at={at} icon={<Icons.Pencil size={12} />}>
          {t('task.renamed', { title: event.title })}
        </Note>
      );
    case 'node-end':
      return (
        <Note at={at} tone={NODE_END_TONE[event.status]} error={event.error && t(event.error)}>
          {t(`task.nodeEnd.${event.status}`)}
        </Note>
      );
    case 'status': {
      const badge = <StatusBadge status={event.status} reason={event.awaitingAnswer ? 'question' : event.reason} />;
      if (changes) {
        return (
          <ActivityGroup kind="status" label={t('task.statusGroup', { count: changes.count })} at={at} detail={badge}>
            {() => changes.events.map((item) => <TaskRow key={item.seq} event={item} />)}
          </ActivityGroup>
        );
      }
      const detail =
        event.reason === 'interrupted' && event.error && event.statusMemo
          ? t('task.pauseWithReason', { message: t(event.error), memo: event.statusMemo })
          : stateDetail(t, event);
      return (
        <Note at={at}>
          {t('task.statusChange')} {badge}
          {detail && <span className="ml-1.5 wrap-anywhere whitespace-pre-wrap text-w-fg-2">{detail}</span>}
        </Note>
      );
    }
    default:
      return <AgentEventRow event={event} />;
  }
});
