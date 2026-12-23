import type { ChatRecord } from '@yes-chef/core/api';
import { useState } from 'react';
import { useChats, useDeleteChat } from '../../api';
import { errorText, useT } from '../../i18n';
import { Link, navigate } from '../../router';
import { CHAT_STATUS_TONE, isBusy } from '../../status';
import { Alert, ListStatus, IconButton, Icons } from '../../ui';
import { Dialog } from '../../ui/Dialog';

const ariaCurrent = (on: boolean) => (on ? ('page' as const) : undefined);

export function ChatList({ current }: { current: string | undefined }) {
  const t = useT();
  const chats = useChats();
  // The chat to be deleted. Since the state may change while the window is open, re-fetch the chat from the list.
  // If the `chat-deleted` stream arrives before the deletion response, remove the chat from the list, but keep the
  // window open until it receives the deletion response.
  const [deleting, setDeleting] = useState<ChatRecord | null>(null);
  const target = deleting ? (chats.data?.find((chat) => chat.id === deleting.id) ?? deleting) : null;

  return (
    <aside className="ch-side" aria-label={t('screen.chat.list')}>
      <h1 className="sr-only">{t('nav.chats')}</h1>
      <Link to={{ name: 'chats' }} className="ch-new" aria-current={ariaCurrent(current === undefined)}>
        <Icons.Plus size={16} aria-hidden="true" />
        {t('screen.chat.new')}
      </Link>
      <div className="ch-history w-scroll">
        {!chats.isSuccess ? (
          <ListStatus query={chats} title={t('screen.chat.listFailed')} />
        ) : chats.data.length === 0 ? (
          <p className="px-2 py-2 text-w-fg-3">{t('screen.chat.listEmpty')}</p>
        ) : (
          <>
            <h2 className="ch-recent">{t('screen.chat.recent')}</h2>
            <ul aria-label={t('screen.chat.list')} className="flex flex-col gap-px">
              {chats.data.map((chat) => (
                <li key={chat.id} className="group relative">
                  <ChatRow chat={chat} current={chat.id === current} onDelete={() => setDeleting(chat)} />
                </li>
              ))}
            </ul>
          </>
        )}
      </div>
      {target ? (
        <DeleteChatDialog
          chat={target}
          onClose={() => setDeleting(null)}
          onDeleted={() => {
            setDeleting(null);
            if (target.id === current) navigate({ name: 'chats' });
          }}
        />
      ) : null}
    </aside>
  );
}

function ChatRow({ chat, current, onDelete }: { chat: ChatRecord; current: boolean; onDelete(): void }) {
  const t = useT();
  const status = isBusy(chat.status)
    ? chat.approval?.questions
      ? t('task.question.pending')
      : t(`chatStatus.${chat.status}`)
    : undefined;
  return (
    <>
      <Link
        to={{ name: 'chat', id: chat.id }}
        className="ch-entry"
        aria-current={ariaCurrent(current)}
        aria-label={status ? t('nav.taskRow', { title: chat.title, status }) : chat.title}
        title={chat.title}
      >
        <span className="truncate">{chat.title}</span>
        {status && (
          <span
            className="inline-flex items-center gap-1.5 text-w-xs text-w-fg-3"
            data-tone={CHAT_STATUS_TONE[chat.status]}
          >
            <i className="w-dot" data-pulse={chat.status === 'running' ? '' : undefined} />
            {status}
          </span>
        )}
      </Link>
      <IconButton
        label={t('screen.chat.deleteLabel', { title: chat.title })}
        className="absolute top-1/2 right-0.5 size-6 -translate-y-1/2 group-focus-within:opacity-100 group-hover:opacity-100 [@media(hover:hover)]:opacity-0"
        onClick={onDelete}
      >
        <Icons.Trash2 size={14} />
      </IconButton>
    </>
  );
}

function DeleteChatDialog({ chat, onClose, onDeleted }: { chat: ChatRecord; onClose(): void; onDeleted(): void }) {
  const t = useT();
  const remove = useDeleteChat();
  const busy = isBusy(chat.status);

  return (
    <Dialog
      open
      onClose={onClose}
      title={t('screen.chat.delete.title')}
      size="sm"
      confirm={{
        danger: true,
        label: t('action.delete'),
        disabled: busy || remove.isPending,
        onClick: () => remove.mutate(chat.id, { onSuccess: onDeleted }),
      }}
    >
      <p>{t('screen.chat.delete.body', { title: chat.title })}</p>
      {busy ? <p className="w-hint mt-2">{t('screen.chat.delete.busy')}</p> : null}
      {remove.isError ? (
        <Alert className="mt-2">{t('screen.chat.deleteFailed', { error: errorText(t, remove.error) })}</Alert>
      ) : null}
    </Dialog>
  );
}
