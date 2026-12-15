import type { ChatRecord } from '@yes-chef/core/api';
import { useId, useState } from 'react';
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
  const labelId = useId();
  // The chat to be deleted. Since the state may change while the window is open, re-fetch the chat from the list.
  // If the `chat-deleted` stream arrives before the deletion response, remove the chat from the list, but keep the
  // window open until it receives the deletion response.
  const [deleting, setDeleting] = useState<ChatRecord | null>(null);
  const target = deleting ? (chats.data?.find((chat) => chat.id === deleting.id) ?? deleting) : null;

  return (
    <aside className="ch-side" aria-labelledby={labelId}>
      <h2 id={labelId} className="sr-only">
        {t('screen.chat.list')}
      </h2>
      <div className="shrink-0 px-2.5 pt-3 pb-2">
        <Link
          to={{ name: 'chats' }}
          className="w-btn w-full justify-start"
          aria-current={ariaCurrent(current === undefined)}
        >
          <Icons.Plus size={14} />
          {t('screen.chat.new')}
        </Link>
      </div>
      <div className="w-side-scroll w-scroll">
        {!chats.isSuccess ? (
          <ListStatus query={chats} title={t('screen.chat.listFailed')} />
        ) : chats.data.length === 0 ? (
          <p className="px-2 py-2 text-w-fg-3">{t('screen.chat.listEmpty')}</p>
        ) : (
          <ul aria-labelledby={labelId} className="flex flex-col gap-px">
            {chats.data.map((chat) => (
              <li key={chat.id} className="group relative">
                <ChatRow chat={chat} current={chat.id === current} onDelete={() => setDeleting(chat)} />
              </li>
            ))}
          </ul>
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
  const busy = isBusy(chat.status);
  const status = chat.approval?.questions ? t('task.question.pending') : t(`chatStatus.${chat.status}`);
  return (
    <>
      <Link
        to={{ name: 'chat', id: chat.id }}
        className="w-side-row pr-8"
        aria-current={ariaCurrent(current)}
        aria-label={busy ? t('nav.taskRow', { title: chat.title, status }) : chat.title}
        title={chat.title}
      >
        <span className="min-w-0 flex-1 truncate">{chat.title}</span>
        {busy ? (
          <span className="w-side-status inline-flex items-center gap-1.5" data-tone={CHAT_STATUS_TONE[chat.status]}>
            <i className="w-dot" data-pulse={chat.status === 'running' ? '' : undefined} />
            {status}
          </span>
        ) : null}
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
