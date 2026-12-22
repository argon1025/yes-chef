import { useEffect, useMemo, useState } from 'react';
import { useUpdate } from '../api';
import { notificationText, useLanguage, useT } from '../i18n';
import { navigate } from '../router';
import { Button, Icons, usePopup } from '../ui';
import { NOTIFICATION_TONE, targetOf, useNotifications, type InAppNotification } from './notifications';

const PREVIEW_MS = 8_000;

function NotificationPreview({ item, onOpen }: { item: InAppNotification; onOpen(): void }) {
  const t = useT();
  const [visible, setVisible] = useState(true);
  useEffect(() => {
    const timeout = setTimeout(() => setVisible(false), PREVIEW_MS);
    return () => clearTimeout(timeout);
  }, []);
  if (!visible) return null;
  const { title, body } = notificationText(t, item);
  return (
    <button type="button" className="w-notification-preview" data-tone={NOTIFICATION_TONE[item.kind]} onClick={onOpen}>
      <i className="w-dot shrink-0" />
      <span className="truncate">
        <strong className="font-medium text-w-fg">{title}</strong>
        {body && <span> · {body}</span>}
      </span>
    </button>
  );
}

export function NotificationCenter() {
  const t = useT();
  const language = useLanguage();
  const timestamp = useMemo(
    () => new Intl.DateTimeFormat(language, { dateStyle: 'medium', timeStyle: 'medium' }),
    [language],
  );
  const popup = usePopup('dialog');
  const { history, markRead, push } = useNotifications();
  // The startup check can finish before the renderer subscribes to the stream.
  const update = useUpdate().data;
  useEffect(() => {
    if (update?.available && update.latest) push({ kind: 'update', version: update.latest });
  }, [push, update]);
  const latest = history[0];
  const count = history.filter((item) => !item.read).length;
  const label = t('notifications.center');
  function open(item: InAppNotification) {
    markRead(item.id);
    popup.close();
    navigate(targetOf(item));
  }
  return (
    <div {...popup.container} className="w-notification-area">
      <div className="min-w-0" aria-live="polite" aria-atomic="true">
        {latest && !latest.read && <NotificationPreview key={latest.id} item={latest} onOpen={() => open(latest)} />}
      </div>
      <button
        {...popup.trigger}
        type="button"
        className="w-notification-button"
        aria-label={count ? label + ' · ' + t('notifications.unread', { count }) : label}
        title={label}
      >
        <Icons.Bell size={15} />
        <span>{t('notifications.label')}</span>
        {count > 0 && <b>{count}</b>}
      </button>
      {popup.open && (
        <div {...popup.panel} aria-label={label} className="w-menu w-notifications">
          <div className="flex min-h-11 shrink-0 items-center gap-2 border-b border-w-line px-3">
            <h2 className="font-semibold">{t('notifications.label')}</h2>
            {count > 0 && <span className="text-w-sm text-w-blue">{count}</span>}
            {history.length > 0 && (
              <Button variant="quiet" className="ml-auto text-w-sm" aria-disabled={!count} onClick={() => markRead()}>
                <Icons.CheckCheck size={14} />
                {t('notifications.readAll')}
              </Button>
            )}
          </div>
          {history.length === 0 ? (
            <p className="py-8 text-center text-w-fg-3">{t('notifications.empty')}</p>
          ) : (
            <ol className="w-scroll min-h-0 overflow-y-auto overscroll-contain p-1">
              {history.map((item) => {
                const { title, body } = notificationText(t, item);
                return (
                  <li key={item.id}>
                    <button
                      type="button"
                      data-tone={NOTIFICATION_TONE[item.kind]}
                      data-unread={!item.read || undefined}
                      onClick={() => open(item)}
                    >
                      <i className="w-dot" />
                      <span className="grid min-w-0 flex-1 gap-1">
                        <strong className="line-clamp-2 font-semibold wrap-anywhere">{title}</strong>
                        {body && <span className="text-[12.5px] wrap-anywhere text-w-fg-2">{body}</span>}
                        <time dateTime={item.receivedAt} className="text-w-xs text-w-fg-3">
                          {timestamp.format(new Date(item.receivedAt))}
                        </time>
                      </span>
                      <Icons.ChevronRight size={14} className="mt-0.5 shrink-0 text-w-fg-3" />
                    </button>
                  </li>
                );
              })}
            </ol>
          )}
        </div>
      )}
    </div>
  );
}
