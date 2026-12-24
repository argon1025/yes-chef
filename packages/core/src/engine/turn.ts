import { problems } from './problems.js';
import { prompts, type NodeContract } from '../prompts/index.js';
import { CoreError, diagnostic, errorMessage, type Diagnostic } from '../errors.js';
import { defined } from '../json.js';
import {
  AgentUnavailableError,
  type AgentAdapter,
  type AgentEvent,
  type AgentRun,
  type PendingRequest as Request,
  type UserReply,
  type UserQuestion,
  type StartOptions,
} from '../agents/adapter.js';
import type { AgentEventBody } from '../records.js';
import type { Execution } from './runtime.js';
import { nodeEnv } from './node-env.js';

type TurnHost = Pick<Execution, 'apiUrl' | 'cliBinDir' | 'signal' | 'background' | 'log'>;

export type DeclareCommand = { state: 'ask' } | { state: 'done'; raw: string };
export type TurnEnd =
  | Extract<AgentEvent, { type: 'closed' } | { type: 'turn-end'; ok: true }>
  | { type: 'turn-end'; ok: false; error: Diagnostic; sessionCostUsd?: number };
type Pending = { request: Request; resolve: (reply: UserReply) => void };

function validAnswer(question: UserQuestion, values: string[]) {
  if (!values.length || (!question.multiSelect && values.length !== 1)) return false;
  if (new Set(values).size !== values.length || values.some((v) => !v.trim())) return false;
  const custom = values.filter((v) => !question.options.some((option) => option.label === v));
  return custom.length === 0 || (question.allowCustom && custom.length === 1);
}

interface Observer {
  dispose(): void;
  finish(event: TurnEnd): void | Promise<void>;
  continued?(): void;
  session?(id: string): void;
  sessionTokens?(total: number): void;
  record?(event: AgentEventBody): void;
  approval?(request?: Request): void;
  stop?(): string | null;
}

type Scope =
  { chat: string } | { run: string; runKind: 'task'; contract: NodeContract } | { run: string; runKind: 'list' };

type Launch = Pick<StartOptions, 'cwd' | 'model' | 'effort' | 'permissionMode' | 'resumeSessionId'> & { scope: Scope };

// The same scope determines the CLI environment, instructions and command access.
function instructions(scope: Scope) {
  if ('chat' in scope) return { systemPrompt: prompts.chatSystem, allowCli: true };
  if (scope.runKind === 'list') return { systemPrompt: prompts.listSystem, denyMessage: prompts.listToolDenied };
  return { systemPrompt: prompts.nodeSystem(scope.contract) };
}

/**
 * Handles only one lifecycle and approval/question ordering. The next state of tasks, conversations, and lists is
 * determined by their respective callers.
 */
export class AgentTurn {
  private handle?: AgentRun;
  private pending: Pending[] = [];
  private visible?: Pending;
  private phase: 'ready' | 'active' | 'closed' = 'ready';
  private readonly ended = Promise.withResolvers<void>();
  private readonly followUps: string[] = [];
  private deferStop = false;
  session?: string;

  get active() {
    return this.phase === 'active';
  }
  get closed() {
    return this.phase === 'closed';
  }

  constructor(
    private ctx: TurnHost,
    private key: string,
    private observer: Observer,
  ) {}

  start(adapter: AgentAdapter, { scope, ...options }: Launch): Diagnostic | undefined {
    const { ctx, observer } = this;
    const gone = () => this.closed || ctx.signal.aborted;
    const stop = () => (gone() ? null : (observer.stop?.() ?? null));
    try {
      this.session = options.resumeSessionId;
      const env = nodeEnv({ ...scope, apiUrl: ctx.apiUrl(), cliBinDir: ctx.cliBinDir });
      this.handle = adapter.start(
        { ...defined(options), env, denyMessage: prompts.toolDenied, ...instructions(scope) },
        {
          // The hook runs before the adapter knows whether the response includes the follow-up.
          // Check declarations on the final result so reminders cannot get ahead of user input.
          onStop: () => (this.deferStop ? null : stop()),
          onApproval: async ({ signal, id, tool, input }) =>
            !gone() && !!observer.approval && (await this.enqueue(signal, { id, tool, input })) === true,
          onQuestion: async ({ signal, id, tool, questions }) => {
            if (gone() || !observer.approval) return null;
            const reply = await this.enqueue(signal, { id, tool, questions });
            return Array.isArray(reply) ? reply : null;
          },
          onEvent: (event) => {
            if (gone()) return;
            if (event.type === 'turn-end' || event.type === 'closed') {
              if (event.type === 'turn-end' && event.ok && (!adapter.supports.stopHook || this.deferStop)) {
                this.deferStop = false;
                const reply = stop();
                if (reply !== null) return this.send(reply);
              }
              this.finish(
                event.type === 'turn-end' && !event.ok
                  ? {
                      type: 'turn-end',
                      ok: false,
                      error: problems.turnFailed(event.message),
                      sessionCostUsd: event.sessionCostUsd,
                    }
                  : event,
              );
            } else if (event.type === 'turn-continued') {
              if (observer.continued) ctx.background(this.key, observer.continued);
            } else if (event.type === 'session') {
              if (options.resumeSessionId && event.sessionId !== options.resumeSessionId) {
                return this.finish({ type: 'turn-end', ok: false, error: problems.sessionUnavailable('changed') });
              }
              this.session = event.sessionId;
              if (observer.session) ctx.background(this.key, () => observer.session?.(event.sessionId));
            } else if (event.type === 'session-tokens') {
              if (observer.sessionTokens && Number.isSafeInteger(event.total) && event.total > 0)
                ctx.background(this.key, () => observer.sessionTokens?.(event.total));
            } else if (event.type === 'text') {
              if (event.text.trim()) observer.record?.({ kind: 'text', text: event.text });
            } else if (event.type === 'tool') {
              const { name, input, startsSubagent } = event;
              observer.record?.({ kind: 'tool', name, input, startsSubagent });
            } else if (event.type === 'subagent') {
              observer.record?.({ kind: 'subagent', agent: event.agent });
            } else if (event.type === 'compact') {
              observer.record?.({ kind: 'compact', preTokens: event.preTokens, postTokens: event.postTokens });
            }
          },
        },
      );
      if (this.closed) this.handle.close();
    } catch (error) {
      if (!(error instanceof AgentUnavailableError)) ctx.log(`Could not start agent ${adapter.id}.`, error);
      this.close();
      return problems.agentUnavailable(errorMessage(error));
    }
  }

  private finish(event: TurnEnd) {
    if (this.closed) return;
    this.close();
    this.ctx.background(this.key, () => this.observer.finish(event));
  }

  // Even in compact mode, receives user-sent messages. The first message cannot be declared before it is sent.
  followUp(text: string) {
    this.deferStop = true;
    if (this.active) this.send(text);
    else if (!this.closed) this.followUps.push(text);
  }

  send(text: string) {
    if (this.closed || !this.handle) return;
    this.phase = 'active';
    try {
      this.handle.send(text);
      for (const next of this.followUps.splice(0)) if (!this.closed) this.handle.send(next);
    } catch (error) {
      this.finish({ type: 'turn-end', ok: false, error: problems.turnFailed(errorMessage(error)) });
    }
  }

  async compact() {
    try {
      await Promise.race([this.handle?.compact(), this.ended.promise]);
    } catch (error) {
      this.ctx.log(`Could not compact the conversation for ${this.key}.`, error);
    }
  }

  // Approval and rollback requests come via adapter callbacks, and responses are processed within the existing
  // task/conversation queue.
  private enqueue(signal: AbortSignal, request: Request) {
    if (signal.aborted) return Promise.resolve(false);
    const { promise, resolve } = Promise.withResolvers<UserReply>();
    const pending = { request, resolve };
    const withdraw = () => {
      const index = this.pending.indexOf(pending);
      if (index < 0) return;
      this.pending.splice(index, 1);
      resolve(false);
      if (index === 0) this.ctx.background(this.key, () => this.present());
    };
    signal.addEventListener('abort', withdraw, { once: true });
    this.pending.push(pending);
    if (this.pending.length === 1) this.ctx.background(this.key, () => this.present());
    return promise.finally(() => signal.removeEventListener('abort', withdraw));
  }

  private present() {
    const next = this.pending[0];
    if (this.closed || this.visible === next) return;
    this.visible = next;
    if (next) this.observer.record?.({ kind: 'approval-request', ...next.request });
    this.observer.approval?.(next?.request);
  }

  answer(id: string, reply: UserReply) {
    const head = this.pending[0];
    if (!head || head !== this.visible || head.request.id !== id) return false;
    const { questions } = head.request;
    if (Array.isArray(reply)) {
      if (!questions || reply.length !== questions.length || !questions.every((q, i) => validAnswer(q, reply[i]!)))
        throw new CoreError('INVALID', diagnostic('ANSWER_INVALID', 'Enter an answer that matches the question.'));
      // Secret responses are delivered only to the requesting process and are not included in events or SSE.
      const answers = reply.map((values, i) => (questions[i]!.isSecret ? [] : values));
      this.observer.record?.({ kind: 'approval-answer', id, allow: true, answers });
    } else {
      if (questions && reply) throw new CoreError('INVALID', diagnostic('ANSWER_REQUIRED', 'An answer is required.'));
      this.observer.record?.({ kind: 'approval-answer', id, allow: reply });
    }
    this.pending.shift();
    head.resolve(reply);
    this.present();
    return true;
  }

  close(interrupt = false) {
    if (this.closed) return;
    this.phase = 'closed';
    this.ended.resolve();
    for (const item of this.pending.splice(0)) item.resolve(false);
    this.visible = undefined;
    try {
      if (interrupt) this.handle?.interrupt();
    } catch (error) {
      this.ctx.log(`Failed to interrupt ${this.key}`, error);
    }
    try {
      this.handle?.close();
    } catch (error) {
      this.ctx.log(`Failed to stop agent ${this.key}`, error);
    }
    this.observer.dispose();
  }
}

/**
 * Reminds an agent that stops without declaring a result or a question, at most twice. The Stop hook uses this, and
 * so do adapters without hooks after a turn ends.
 */
export function reminders(message: string, blocked?: (count: number) => void) {
  let count = 0;
  return () => {
    if (count >= 2) return null;
    count++;
    blocked?.(count);
    return message;
  };
}
