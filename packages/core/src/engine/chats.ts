import { AgentTurn, type TurnEnd } from './turn.js';
import { defined } from '../json.js';
import type { ChatMessageRequest } from './contracts.js';
import type { ChatNotice } from '../prompts/index.js';
import { byRecentChat } from '../order.js';
import type { ChatEventBody, ChatRecord, ChatWorkflowRef } from '../records.js';
import type { Execution, Runtime } from './runtime.js';
import { chargeSession } from './cost.js';
import { cleanTitle } from './task-title.js';
import { EngineError, type ChatApi } from './types.js';
import type { EngineDeps } from './ports.js';

type ChatServices = Execution & Pick<Runtime, 'workflowName' | 'track'>;
interface Chats {
  start(): Promise<void>;
  stop(): void;
  api: ChatApi;
  recordSaved(
    chatId: string | undefined,
    body: Extract<ChatEventBody, { kind: 'workflow-saved' | 'profile-saved' }>,
  ): void;
}

const chatLock = (id: string) => `chat:${id}`;

export function chatTitle(text: string): string {
  const line = text.split(/\r?\n/).find((item) => item.trim() !== '') ?? '';
  return cleanTitle(line);
}

export function createChats(ctx: ChatServices, store: EngineDeps['chats']): Chats {
  const procs = new Map<string, AgentTurn>();

  function requireChat(id: string): ChatRecord {
    const chat = store.get(id);
    if (!chat) throw new EngineError('NOT_FOUND', `Assistant conversation not found: ${id}`);
    return chat;
  }

  function conflict(chat: ChatRecord, action: string): EngineError {
    return new EngineError(
      'CONFLICT',
      `Cannot ${action} assistant conversation ${chat.id} while its status is ${chat.status}.`,
    );
  }

  function record(chatId: string, body: ChatEventBody, session?: string): void {
    const input = session === undefined ? body : { ...body, session };
    void ctx.track(
      store.appendEvent(chatId, input).then(
        (event) => ctx.emit({ type: 'chat-event', chatId, event }),
        (error: unknown) => ctx.log(`Could not record an event for assistant conversation ${chatId}.`, error),
      ),
    );
  }

  function save(chat: ChatRecord): void {
    chat.updatedAt = ctx.now();
    ctx
      .track(store.save(chat))
      .catch((error: unknown) => ctx.log(`Could not save assistant conversation ${chat.id}.`, error));
    ctx.emit({ type: 'chat', chat: structuredClone(chat) });
  }

  function notify(chat: ChatRecord, kind: ChatNotice, extra: { message?: string; tool?: string } = {}): void {
    const content = ctx.text().chatNotification(kind, { chat: chat.title, ...extra });
    ctx.notify({ kind, ...content, chatId: chat.id });
  }

  function act(id: string, change: (chat: ChatRecord, turn?: AgentTurn) => void | Promise<void>) {
    return ctx.lock(chatLock(id), async () => {
      await change(requireChat(id), procs.get(id));
      return requireChat(id);
    });
  }

  async function prepareMessage({ text, workflows, agent }: ChatMessageRequest & { agent?: string }) {
    if (!text.trim()) throw new EngineError('INVALID', 'The message is empty.');
    if (agent !== undefined && !ctx.agents.get(agent))
      throw new EngineError('INVALID', ctx.text().reason.unknownAgent(agent));
    const targets: ChatWorkflowRef[] = [];
    for (const id of new Set(workflows)) {
      const name = await ctx.workflowName(id);
      if (name === null) throw new EngineError('INVALID', `Target workflow not found: ${id}`);
      targets.push({ id, name });
    }
    return targets;
  }

  function applyPermission(chat: ChatRecord, { permission }: ChatMessageRequest) {
    if (permission === undefined || permission === (chat.permission ?? '')) return false;
    if (permission) chat.permission = permission;
    else delete chat.permission;
    return true;
  }

  function release(chat: ChatRecord) {
    chat.status = 'idle';
    delete chat.approval;
    save(chat);
  }

  function finish(id: string, session: string | undefined, event: TurnEnd) {
    const chat = store.get(id);
    if (!chat) return;
    const reason = ctx.text().reason;
    let message: string | undefined;
    if (event.type === 'closed') {
      message = reason.chatClosed(event.message);
      record(id, { kind: 'error', message });
    } else {
      if (!event.ok) message = reason.turnFailed(event.message);
      const costUsd = chargeSession(chat, event.sessionCostUsd);
      record(id, defined({ kind: 'turn-end', ok: event.ok, message, costUsd }), session);
    }
    // While waiting for a termination event, a new process might have been spawned.
    if (procs.has(id)) save(chat);
    else release(chat);
    if (message === undefined) notify(chat, 'done');
    else notify(chat, 'error', { message });
  }

  function deliver(chat: ChatRecord, text: string, targets: ChatWorkflowRef[]) {
    const { id, agent } = chat;
    const live = procs.get(id);
    record(id, targets.length ? { kind: 'user', text, workflows: targets } : { kind: 'user', text }, live?.session);
    const message = targets.length ? `${text}\n\n${ctx.text().chatTargets(targets)}` : text;
    if (live) return live.send(message);
    if (ctx.signal.aborted) return;

    const turn = new AgentTurn(ctx, chatLock(id), {
      dispose() {
        if (procs.get(id) === turn) procs.delete(id);
      },
      session(next) {
        const current = store.get(id);
        if (!current || current.sessionId === next) return;
        if (current.sessionId !== undefined) delete current.sessionCostUsd;
        current.sessionId = next;
        save(current);
      },
      record: (event) => record(id, event, turn.session),
      approval(request) {
        const current = requireChat(id);
        if (request) current.approval = request;
        else delete current.approval;
        current.status = request ? 'approval' : 'running';
        save(current);
        if (request) notify(current, request.questions ? 'question' : 'approval', { tool: request.tool });
      },
      finish: (event) => finish(id, turn.session, event),
    });

    const adapter = ctx.agents.get(agent);
    if (adapter) procs.set(id, turn);
    const reason = adapter
      ? turn.start(adapter, () => ({
          chat: id,
          cwd: store.workspaceDir(id),
          allowCli: true,
          systemPrompt: ctx.text().chatSystem({ agents: ctx.agents.ids }),
          model: chat.model,
          permissionMode: chat.permission,
          resumeSessionId: chat.sessionId,
        }))
      : ctx.text().reason.unknownAgent(agent);
    if (reason !== undefined) {
      record(id, { kind: 'error', message: reason });
      release(chat);
      return notify(chat, 'error', { message: reason });
    }
    chat.status = 'running';
    delete chat.approval;
    save(chat);
    turn.send(message);
  }

  return {
    async start() {
      await store.load();
      const message = ctx.text().reason.interruptedByExit();
      for (const chat of store.list()) {
        if (chat.status === 'idle') continue;
        // The process that was responding disappeared along with the app. It will be resumed in the next message
        // under the same session.
        record(chat.id, { kind: 'error', message });
        release(chat);
      }
    },

    stop() {
      for (const turn of procs.values()) turn.close();
    },

    api: {
      listChats: () => store.list().sort(byRecentChat),
      getChat: requireChat,
      async getChatEvents(id, after) {
        requireChat(id);
        return store.events(id, after);
      },

      async createChat(request) {
        if (
          !request.agent?.trim() ||
          !request.model?.trim() ||
          request.model.trim() !== request.model ||
          request.model === 'default'
        ) {
          throw new EngineError('INVALID', ctx.text().reason.modelRequired());
        }
        const targets = await prepareMessage(request);
        const id = ctx.newId('chat');
        const at = ctx.now();
        const chat: ChatRecord = {
          id,
          title: chatTitle(request.text),
          agent: request.agent,
          model: request.model,
          status: 'idle',
          createdAt: at,
          updatedAt: at,
        };
        applyPermission(chat, request);
        return ctx.lock(chatLock(id), async () => {
          await store.create(chat);
          ctx.emit({ type: 'chat', chat: structuredClone(chat) });
          deliver(chat, request.text, targets);
          return requireChat(id);
        });
      },

      sendChatMessage(id, request) {
        // When reading the target workflow, it checks the queue of the same conversation to ensure the later
        // message is not delivered prematurely.
        return act(id, async (chat) => {
          const targets = await prepareMessage(request);
          // The modified permission mode is applied starting from the next launched process.
          if (applyPermission(chat, request) && procs.has(id)) save(chat);
          deliver(chat, request.text, targets);
        });
      },

      answerChatApproval(id, approval, reply) {
        return act(id, (chat, proc) => {
          if (chat.status !== 'approval' || chat.approval?.id !== approval || !proc?.answer(approval, reply)) {
            throw new EngineError(
              'CONFLICT',
              `Assistant conversation ${id} is not waiting for a response to approval request ${approval}.`,
            );
          }
        });
      },

      interruptChat(id) {
        return act(id, (chat, proc) => {
          if (!proc && chat.status === 'idle') throw conflict(chat, 'stop');
          record(id, { kind: 'human', action: 'interrupt' });
          proc?.close(true);
          release(chat);
        });
      },

      deleteChat(id) {
        return ctx.lock(chatLock(id), async () => {
          const chat = requireChat(id);
          if (chat.status !== 'idle' || procs.has(id)) {
            throw conflict(chat, 'delete');
          }
          await store.remove(id);
          ctx.emit({ type: 'chat-deleted', chatId: id });
        });
      },
    },
    recordSaved(chatId, body) {
      if (chatId === undefined || !store.get(chatId)) return;
      record(chatId, body);
    },
  };
}
