import type { ChatRecord } from '@yes-chef/core/api';
import { useMemo, useState } from 'react';
import {
  ApiRequestError,
  useAgents,
  useAnswerChatApproval,
  useChat,
  useChatEvents,
  useInterruptChat,
  useSendChatMessage,
} from '../../api';
import { FileWorkspace } from '../../files';
import { useT } from '../../i18n';
import { Link } from '../../router';
import { formatCost } from '../../tasks/model';
import { Button, EmptyState, QueryStatus, Icons } from '../../ui';
import { renderMarkdownPreview } from '../../ui/MarkdownText';
import {
  MessageWait,
  waitingSince,
  ApprovalCard,
  type PendingApproval,
  buildChatTimeline,
  ConversationLog,
} from '../../conversation';
import { ChatComposer, FixedAgent } from './ChatComposer';
import { useTargets, type Targets } from './Targets';
import { ChatRows } from './ChatRows';
import { StatusBadge, isBusy } from '../../status';

export function ChatView({ id }: { id: string }) {
  const t = useT();
  const chat = useChat(id);
  // Conversations that were open but are now deleted are treated as absent and discard the previously held value
  const gone = chat.error instanceof ApiRequestError && chat.error.code === 'NOT_FOUND';

  if (gone) {
    return (
      <EmptyState
        title={t('screen.chat.notFound')}
        description={t('screen.chat.notFoundBody', { id })}
        action={
          <Link to={{ name: 'chats' }} className="w-btn">
            <Icons.Plus size={14} />
            {t('screen.chat.new')}
          </Link>
        }
      />
    );
  }
  if (chat.data) return <Conversation chat={chat.data} />;
  return <QueryStatus query={chat} title={t('screen.chat.loadFailed')} />;
}

function Conversation({ chat }: { chat: ChatRecord }) {
  const t = useT();
  const events = useChatEvents(chat.id);
  const workflows = useTargets();
  const approval = chat.status === 'approval' ? chat.approval : undefined;
  const waiting = chat.status === 'running' && waitingSince(events.data);
  const rows = useMemo(
    () => buildChatTimeline(events.data ?? [], { approval: approval?.id ?? null }),
    [events.data, approval?.id],
  );

  return (
    <div className="relative flex min-h-0 flex-1 flex-col">
      <ChatHead chat={chat} />
      <ConversationLog
        label={t('screen.chat.timeline')}
        contentClassName="ch-column px-5 pt-4 pb-5"
        count={events.data?.length ?? 0}
      >
        {!events.isSuccess ? (
          <QueryStatus query={events} layout="panel" />
        ) : rows.length === 0 ? (
          <p className="py-2 text-w-fg-3">{t('task.empty')}</p>
        ) : (
          <FileWorkspace owner="chats" id={chat.id}>
            <ChatRows rows={rows} workflows={workflows.items} />
          </FileWorkspace>
        )}
        {chat.status === 'running' && !waiting ? (
          <p className="w-shimmer mt-3.5 pl-8 text-[12.5px]" aria-hidden="true">
            {t('chatStatus.running')}
          </p>
        ) : null}
      </ConversationLog>
      <div className="ch-column flex shrink-0 flex-col gap-2.5 px-5 pb-3.5">
        {waiting && <MessageWait since={waiting} />}
        {approval ? (
          // When a request changes, the reason for failing to respond to the previous request is discarded
          <ChatApproval key={approval.id} chatId={chat.id} approval={approval} />
        ) : null}
        <ExistingComposer chat={chat} workflows={workflows} />
      </div>
    </div>
  );
}

function ChatHead({ chat }: { chat: ChatRecord }) {
  const t = useT();
  return (
    <header className="flex h-10 min-w-0 shrink-0 items-center gap-2 border-b border-b-w-line py-0 pr-4 pl-5">
      <h2 className="min-w-0 truncate text-[13px] font-semibold text-w-fg" title={chat.title}>
        {chat.title}
      </h2>
      {isBusy(chat.status) ? <StatusBadge chat={chat.status} question={!!chat.approval?.questions} /> : null}
      {chat.costUsd === undefined ? null : (
        <span className="ml-auto shrink-0 text-[12px] text-w-fg-3 tabular-nums" title={t('tasks.cost.title')}>
          {t('screen.chat.cost', { cost: formatCost(chat.costUsd) })}
        </span>
      )}
    </header>
  );
}

function ChatApproval({ chatId, approval }: { chatId: string; approval: PendingApproval }) {
  return <ApprovalCard id={chatId} approval={approval} answer={useAnswerChatApproval()} />;
}

function ExistingComposer({ chat, workflows }: { chat: ChatRecord; workflows: Targets }) {
  const t = useT();
  const agents = useAgents();
  const agent = agents.data?.find((item) => item.id === chat.agent);
  // Only selected, but not yet sent, values. Once sent, the conversation value takes over and is cleared
  const [picked, setPicked] = useState<string>();
  const permission = picked ?? chat.permission ?? '';
  const send = useSendChatMessage();
  const stop = useInterruptChat();

  return (
    <ChatComposer
      renderPreview={renderMarkdownPreview}
      workflows={workflows}
      questionPending={chat.status === 'approval' && !!chat.approval?.questions}
      agentField={<FixedAgent name={agent?.name ?? chat.agent} />}
      agent={agent}
      fixedModel
      selection={{ model: chat.model, permission }}
      onChange={(next) => setPicked(next.permission)}
      optionHint={t('screen.chat.optionHint')}
      onSend={(message, onSent) => {
        const request = { id: chat.id, ...message, ...(permission !== (chat.permission ?? '') && { permission }) };
        send.mutate(request, {
          onSuccess: () => {
            onSent();
            setPicked(undefined);
          },
        });
      }}
      sending={send.isPending}
      error={send.error ?? stop.error}
      end={
        isBusy(chat.status) ? (
          <Button variant="quiet" disabled={stop.isPending} onClick={() => stop.mutate(chat.id)}>
            <Icons.Square size={12} />
            {t('screen.chat.interrupt')}
          </Button>
        ) : null
      }
    />
  );
}
