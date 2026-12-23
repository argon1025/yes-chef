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
  const send = useSendChatMessage();
  const target = chat.status !== 'approval' ? chatReply(events.data ?? [], chat.status === 'running') : undefined;
  const { replyTo, question } = target ?? {};
  const onReply = useChoiceReply(question, (text, onError) => send.mutate({ id: chat.id, text, replyTo }, { onError }));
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
          <FileWorkspace owner="chats" id={chat.id}>
            <ChatRows rows={rows} workflows={workflows.items} onReply={send.isPending ? undefined : onReply} />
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
        <ExistingComposer chat={chat} workflows={workflows} send={send} />
      </div>
    </div>
  );
}

function ChatApproval({ chatId, approval }: { chatId: string; approval: PendingApproval }) {
  return <ApprovalCard id={chatId} approval={approval} answer={useAnswerChatApproval()} />;
}

function ExistingComposer({
  chat,
  workflows,
  send,
}: {
  chat: ChatRecord;
  workflows: Targets;
  send: ReturnType<typeof useSendChatMessage>;
}) {
  const t = useT();
  const agents = useAgents();
  const agent = agents.data?.find((item) => item.id === chat.agent);
  // Only selected, but not yet sent, values. Once sent, the conversation value takes over and is cleared
  const [picked, setPicked] = useState<string>();
  const permission = picked ?? chat.permission ?? '';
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
