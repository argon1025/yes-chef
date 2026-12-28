import { workflowSetup } from '@yes-chef/workflow';
import { join } from 'node:path';
import { problems } from './problems.js';
import { prompts } from '../prompts/index.js';
import { AgentTurn, type TurnEnd } from './turn.js';
import { defined } from '../json.js';
import type { ChatMessageRequest, WorkflowInspection } from './contracts.js';
import type { ChatNotice } from '../nodes/types.js';
import { CoreError, diagnostic, type Diagnostic } from '../errors.js';
import { byRecentChat } from '../order.js';
import type { ChatEventBody, ChatRecord, ChatWorkflowRef, StoredFile } from '../records.js';
import type { Execution, Runtime } from './runtime.js';
import { chargeSession } from './cost.js';
import { cleanTitle } from './task-title.js';
import { readable } from './files.js';
import type { ChatApi, ChatRestriction } from './types.js';
import type { EngineDeps } from './ports.js';

type ChatServices = Execution & Pick<Runtime, 'workflowName' | 'track'>;
export interface Chats {
  start(): Promise<void>;
  stop(): void;
  api: ChatApi;
  beginWorkflowReview(id: string): void;
  beginWorkflowImport(id: string): ((result: WorkflowInspection) => void) | undefined;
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
  // Scope restrictions to one turn. The latest inspection supersedes earlier requests still in flight.
  const restrictions = new WeakMap<AgentTurn, { access: ChatRestriction }>();

  function requireChat(id: string): ChatRecord {
    const chat = store.get(id);
    if (!chat)
      throw new CoreError(
        'NOT_FOUND',
        diagnostic('CHAT_NOT_FOUND', `Assistant conversation not found: ${id}`, { chat: id }),
      );
    return chat;
  }

  function conflict(chat: ChatRecord, action: string): CoreError {
    return new CoreError(
      'CONFLICT',
      diagnostic(
        'CHAT_STATE',
        `Cannot ${action} assistant conversation ${chat.id} while its status is ${chat.status}.`,
        { chat: chat.id, state: chat.status },
      ),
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

  function notify(chat: ChatRecord, kind: ChatNotice, extra: { error?: Diagnostic; tool?: string } = {}): void {
    ctx.notify({ kind, chat: chat.title, ...extra, chatId: chat.id });
  }

  function act(id: string, change: (chat: ChatRecord, turn?: AgentTurn) => void | Promise<void>) {
    return ctx.lock(chatLock(id), async () => {
      await change(requireChat(id), procs.get(id));
      return requireChat(id);
    });
  }

  async function prepareMessage({ text, workflows, agent }: ChatMessageRequest & { agent?: string }) {
    if (!text.trim()) throw new CoreError('INVALID', diagnostic('MESSAGE_EMPTY', 'The message is empty.'));
    if (agent !== undefined && !ctx.agents.get(agent)) throw new CoreError('INVALID', problems.unknownAgent(agent));
    const targets: ChatWorkflowRef[] = [];
    for (const id of new Set(workflows)) {
      const name = await ctx.workflowName(id);
      if (name === null)
        throw new CoreError(
          'INVALID',
          diagnostic('CHAT_WORKFLOW_NOT_FOUND', `Target workflow not found: ${id}`, { workflow: id }),
        );
      targets.push({ id, name });
    }
    return targets;
  }

  async function checkEffort(agent: string, model: string, effort?: string) {
    if (!effort) return;
    const issue = await ctx.agents.checkEffort(agent, model, effort);
    if (issue) throw new CoreError('INVALID', issue);
  }

  function applyOptions(chat: ChatRecord, request: Pick<ChatMessageRequest, 'permission' | 'effort'>) {
    if (
      request.permission !== undefined &&
      request.permission !== (chat.permission ?? '') &&
      (chat.status !== 'idle' || procs.has(chat.id))
    ) {
      throw conflict(chat, 'change permissions for');
    }
    let changed = false;
    for (const key of ['permission', 'effort'] as const) {
      const value = request[key];
      if (value === undefined || value === (chat[key] ?? '')) continue;
      if (value) chat[key] = value;
      else delete chat[key];
      changed = true;
    }
    return changed;
  }

  function release(chat: ChatRecord) {
    chat.status = 'idle';
    delete chat.approval;
    save(chat);
  }

  function finish(id: string, session: string | undefined, event: TurnEnd) {
    const chat = store.get(id);
    if (!chat) return;
    let error: Diagnostic | undefined;
    if (event.type === 'closed') {
      error = problems.chatClosed(event.message);
      record(id, { kind: 'error', error });
    } else {
      if (!event.ok) error = event.error;
      const costUsd = chargeSession(chat, event.sessionCostUsd);
      record(id, defined({ kind: 'turn-end', ok: event.ok, error, costUsd }), session);
    }
    // While waiting for a termination event, a new process might have been spawned.
    if (procs.has(id)) save(chat);
    else release(chat);
    if (error === undefined) notify(chat, 'done');
    else notify(chat, 'error', { error });
  }

  function deliver(
    chat: ChatRecord,
    { text }: ChatMessageRequest,
    targets: ChatWorkflowRef[],
    attachments?: StoredFile[],
  ) {
    const { id, agent } = chat;
    const live = procs.get(id);
    const workflows = targets.length ? targets : undefined;
    record(id, defined({ kind: 'user' as const, text, workflows, attachments }), live?.session);
    const paths = attachments?.map((file) => join(store.workspaceDir(id), file.path));
    const message = prompts.message({ text, workflows, attachments: paths });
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
      ? turn.start(adapter, {
          scope: { chat: id },
          cwd: store.workspaceDir(id),
          model: chat.model,
          effort: chat.effort,
          permissionMode: chat.permission,
          resumeSessionId: chat.sessionId,
        })
      : problems.unknownAgent(agent);
    if (reason !== undefined) {
      record(id, { kind: 'error', error: reason });
      release(chat);
      return notify(chat, 'error', { error: reason });
    }
    chat.status = 'running';
    delete chat.approval;
    save(chat);
    turn.send(message);
  }

  return {
    async start() {
      await store.load();
      const error = problems.chatInterruptedByExit();
      for (const chat of store.list()) {
        if (chat.status === 'idle') continue;
        // The process that was responding disappeared along with the app. It will be resumed in the next message
        // under the same session.
        record(chat.id, { kind: 'error', error });
        release(chat);
      }
    },

    stop() {
      for (const turn of procs.values()) turn.close();
    },

    beginWorkflowReview(id) {
      const turn = procs.get(id);
      if (turn) restrictions.set(turn, { access: 'review' });
    },
    beginWorkflowImport(id) {
      const turn = procs.get(id);
      if (!turn || restrictions.get(turn)?.access === 'review') return;
      const inspection: { access: ChatRestriction } = { access: 'inspect' };
      restrictions.set(turn, inspection);
      return (result) => {
        if (procs.get(id) !== turn || restrictions.get(turn) !== inspection) return;
        const setup = workflowSetup(result);
        if (setup?.kind === 'install') record(id, { kind: 'plugins-required', plugins: setup.ids });
        else inspection.access = setup ? 'create-profile' : 'create-workflow';
      };
    },
    api: {
      chatRestriction(id) {
        const turn = procs.get(id);
        return turn && restrictions.get(turn)?.access;
      },
      listChats: () => store.list().sort(byRecentChat),
      getChat: requireChat,
      async getChatEvents(id, after) {
        requireChat(id);
        return store.events(id, after);
      },

      async getChatFile(id, path) {
        requireChat(id);
        return readable(store.openFile(id, path));
      },

      async createChat(request, uploads) {
        if (
          !request.agent?.trim() ||
          !request.model?.trim() ||
          request.model.trim() !== request.model ||
          request.model === 'default'
        ) {
          throw new CoreError('INVALID', problems.modelRequired());
        }
        const targets = await prepareMessage(request);
        await checkEffort(request.agent, request.model, request.effort);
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
        applyOptions(chat, request);
        return ctx.lock(chatLock(id), async () => {
          await store.create(chat);
          let attachments: StoredFile[] | undefined;
          try {
            if (uploads?.length) attachments = await store.saveAttachments(id, uploads);
          } catch (error) {
            await store.remove(id);
            throw error;
          }
          ctx.emit({ type: 'chat', chat: structuredClone(chat) });
          deliver(chat, request, targets, attachments);
          return requireChat(id);
        });
      },

      setChatPermission(id, permission) {
        return act(id, (chat) => {
          if (applyOptions(chat, { permission })) save(chat);
        });
      },

      sendChatMessage(id, request, uploads) {
        // When reading the target workflow, it checks the queue of the same conversation to ensure the later
        // message is not delivered prematurely.
        return act(id, async (chat) => {
          const targets = await prepareMessage(request);
          await checkEffort(chat.agent, chat.model, request.effort ?? chat.effort);
          // Two windows can submit the same choice. Check the log under the conversation lock before sending.
          if (request.replyTo !== undefined) {
            const events = await store.events(id, request.replyTo - 1);
            // Background lookups may continue while the agent waits for a decision.
            const latest = events.findLast(
              (event) =>
                event.kind !== 'tool' &&
                event.kind !== 'compact' &&
                event.kind !== 'subagent' &&
                (event.kind !== 'turn-end' || !event.ok),
            );
            if (chat.status === 'approval' || latest?.kind !== 'text' || latest.seq !== request.replyTo) {
              throw new CoreError('CONFLICT', diagnostic('CHAT_ACTION_EXPIRED', 'This question is no longer active.'));
            }
          }
          const changed = applyOptions(chat, request);
          const attachments = uploads?.length ? await store.saveAttachments(id, uploads) : undefined;
          // Effort changes during a run take effect on the next process.
          if (changed && procs.has(id)) save(chat);
          deliver(chat, request, targets, attachments);
        });
      },

      answerChatApproval(id, approval, reply) {
        return act(id, (chat, proc) => {
          if (chat.status !== 'approval' || chat.approval?.id !== approval || !proc?.answer(approval, reply)) {
            throw new CoreError(
              'CONFLICT',
              diagnostic(
                'CHAT_APPROVAL_EXPIRED',
                `Assistant conversation ${id} is not waiting for a response to approval request ${approval}.`,
                { chat: id, approval },
              ),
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
