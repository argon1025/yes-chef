import type { ChatMessageRequest, ChatRecord } from '@yes-chef/core/api';
import { useMemo, useState } from 'react';
import {
  ApiRequestError,
  useAgents,
  useAnswerChatApproval,
  useChat,
  useChatEvents,
  useInterruptChat,
  useSendChatMessage,
  useSetChatPermission,
} from '../../api';
import { ChatFiles } from './ChatFiles';
import { useT } from '../../i18n';
import { Link } from '../../router';
import { Button, EmptyState, QueryStatus, Icons } from '../../ui';
import { renderMarkdownPreview } from '../../ui/MarkdownText';
import {
  MessageWait,
  waitingSince,
  ApprovalCard,
  type PendingApproval,
  buildChatTimeline,
  chatReply,
  ConversationLog,
} from '../../conversation';
import { useChoiceReply } from '../../conversation/Timeline';
import { ChatComposer, FixedAgent } from './ChatComposer';
import { useTargets, type Targets } from './Targets';
import { ChatRows } from './ChatRows';
import { rememberEffort } from './preferences';
import { isBusy } from '../../status';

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
  const input = useChatInput(chat);
  const target = chat.status !== 'approval' ? chatReply(events.data ?? []) : undefined;
  const { replyTo, question } = target ?? {};
  const onReply = useChoiceReply(question, (text, onError) => input.onSend({ text, replyTo }, undefined, onError));
  const rows = useMemo(
    () => buildChatTimeline(events.data ?? [], { approval: approval?.id ?? null, question }),
    [events.data, approval?.id, question],
  );

  return (
    <div className="relative flex min-h-0 flex-1 flex-col">
      <h2 className="sr-only">{chat.title}</h2>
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
          <ChatFiles key={chat.id} chat={chat.id}>
            <ChatRows rows={rows} workflows={workflows.items} onReply={input.sending ? undefined : onReply} />
          </ChatFiles>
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
        <ExistingComposer chat={chat} workflows={workflows} input={input} />
      </div>
    </div>
  );
}

function ChatApproval({ chatId, approval }: { chatId: string; approval: PendingApproval }) {
  return <ApprovalCard id={chatId} approval={approval} answer={useAnswerChatApproval()} />;
}

function useChatInput(chat: ChatRecord) {
  const send = useSendChatMessage();
  const savePermission = useSetChatPermission();
  const [pickedEffort, setPickedEffort] = useState<string>();
  const permission = chat.permission ?? '';
  const effort = pickedEffort ?? chat.effort ?? '';
  return {
    selection: { model: chat.model, effort, permission },
    onChange(next: { permission?: string; effort?: string }) {
      if (next.permission !== undefined) savePermission.mutate({ id: chat.id, permission: next.permission });
      if (next.effort !== undefined) setPickedEffort(next.effort);
    },
    sending: send.isPending || savePermission.isPending,
    error: savePermission.error ?? send.error,
    onSend(message: ChatMessageRequest & { files?: readonly File[] }, onSent?: () => void, onError?: () => void) {
      const request = { id: chat.id, ...message, ...(effort !== (chat.effort ?? '') && { effort }) };
      send.mutate(request, {
        onSuccess: () => {
          if (request.effort !== undefined) rememberEffort(chat.agent, chat.model, request.effort);
          onSent?.();
          setPickedEffort(undefined);
        },
        onError,
      });
    },
  };
}

function ExistingComposer({
  chat,
  workflows,
  input,
}: {
  chat: ChatRecord;
  workflows: Targets;
  input: ReturnType<typeof useChatInput>;
}) {
  const t = useT();
  const agents = useAgents();
  const agent = agents.data?.find((item) => item.id === chat.agent);
  const stop = useInterruptChat();

  return (
    <ChatComposer
      renderPreview={renderMarkdownPreview}
      workflows={workflows}
      questionPending={chat.status === 'approval' && !!chat.approval?.questions}
      agentField={<FixedAgent name={agent?.name ?? chat.agent} />}
      agent={agent}
      fixedModel
      permissionLocked={isBusy(chat.status)}
      {...input}
      optionHint={t('screen.chat.optionHint')}
      error={input.error ?? stop.error}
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
