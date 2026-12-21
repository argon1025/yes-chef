import type { Notification } from '@yes-chef/core/api';
import { useEffect } from 'react';
import { notificationText, useT } from '../i18n';
import { navigate, taskRoute, type Route } from '../router';
import { REASON_TONE } from '../status';
import { IconButton, type Tone, Icons } from '../ui';
import { useNotifications, type InAppNotification } from './notifications';

/**
 * Duration for which a notification is displayed. Since OS notifications are shown together, they are not kept
 * for long.
 */
export const NOTIFICATION_MS = 8_000;

/**
 * Color for notification types. Notifications indicating a task is waiting for user response or paused use the color
 * corresponding to the reason. Notifications from the "send notification" node are blue. The end of a helper
 * conversation turn (`done`) is shown in green, while turn errors and approval requests use the same color as the
 * task.
 */
export const NOTIFICATION_TONE: Record<Notification['kind'], Tone> = {
  question: REASON_TONE.question,
  approval: REASON_TONE.approval,
  review: REASON_TONE.review,
  error: REASON_TONE.error,
  undeclared: REASON_TONE.undeclared,
  node: 'blue',
  done: REASON_TONE.done,
};

/** The assistant conversation or the task that the notification is about */
function targetOf(item: InAppNotification): Route | null {
  if (item.chatId) return { name: 'chat', id: item.chatId };
  if (!item.taskId || !item.workflow) return null;
  return taskRoute({ workflow: item.workflow, id: item.taskId });
}

/** On-screen notification. Appears in the bottom-right corner and disappears briefly afterward. */
export function Toasts() {
  const t = useT();
  const items = useNotifications((state) => state.items);

  return (
    <div
      role="region"
      aria-label={t('notifications.label')}
      aria-live="polite"
      className="pointer-events-none fixed right-4 bottom-4 z-80 flex w-[min(360px,100%-32px)] flex-col gap-2"
    >
      {items.map((item) => (
        <Toast key={item.id} item={item} />
      ))}
    </div>
  );
}

function Toast({ item }: { item: InAppNotification }) {
  const t = useT();
  const dismiss = useNotifications((state) => state.dismiss);
  const target = targetOf(item);
  const { title, body } = notificationText(t, item);

  useEffect(() => {
    const timer = setTimeout(() => dismiss(item.id), NOTIFICATION_MS);
    return () => clearTimeout(timer);
  }, [item.id, dismiss]);

  const content = (
    <>
      <span className="truncate font-medium">{title}</span>
      {body ? <span className="line-clamp-2 text-w-fg-2">{body}</span> : null}
    </>
  );

  return (
    <div className="w-toast" data-tone={NOTIFICATION_TONE[item.kind]}>
      <i className="w-dot mt-3 ml-2" />
      {target ? (
        <button
          type="button"
          className="w-toast-body hover:bg-w-hover"
          onClick={() => {
            dismiss(item.id);
            navigate(target);
          }}
        >
          {content}
        </button>
      ) : (
        <div className="w-toast-body">{content}</div>
      )}
      <IconButton label={t('notifications.dismiss')} onClick={() => dismiss(item.id)}>
        <Icons.X size={14} />
      </IconButton>
    </div>
  );
}
