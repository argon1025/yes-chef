import { errorMessage } from '../../errors.js';
import { isObject, type Fields } from '../../json.js';
import {
  AgentUnavailableError,
  type AgentAdapter,
  type AgentEvent,
  type AgentRun,
  type Handlers,
  type StartOptions,
} from '../adapter.js';
import { mergeEnv, type Env } from '../env.js';
import { itemEvent } from './events.js';
import { createModelList } from './models.js';
import { readUsage } from './usage.js';
import { CodexRequestError, CodexServer, RPC_TIMEOUT_MS } from './server.js';
import { cliTool, handleRequest, type Cli } from './tools.js';

const DEFAULT_MODE = 'workspace-write';
const NODE_MODE = 'danger-full-access';
const SANDBOX_TYPES = new Map([
  ['read-only', 'readOnly'],
  [DEFAULT_MODE, 'workspaceWrite'],
  [NODE_MODE, 'dangerFullAccess'],
]);

export function createCodexAdapter(cli: Cli, env: Env = process.env): AgentAdapter {
  return {
    id: 'codex',
    name: 'Codex',
    nodeDefaultPermission: NODE_MODE,
    supports: { compact: true, stopHook: false },
    models: createModelList(env),
    usage: (signal) => readUsage(env, signal),
    permissionModes: () => [
      { id: DEFAULT_MODE, label: 'Workspace write', default: true },
      { id: 'read-only', label: 'Read only' },
      { id: NODE_MODE, label: 'Full access (no approvals)' },
    ],
    start: (options, handlers) => start(cli, mergeEnv(env, options.env), options, handlers),
  };
}

function start(cli: Cli, env: Env, options: StartOptions, handlers: Handlers): AgentRun {
  const { cwd, model, resumeSessionId, permissionMode: sandbox = DEFAULT_MODE } = options;
  if (!model?.trim() || model === 'default') throw new AgentUnavailableError('Specify a model.');
  const mode = SANDBOX_TYPES.get(sandbox);
  if (!mode) throw new AgentUnavailableError(`Codex does not support the ${sandbox} permission mode.`);

  let closed = false;
  let threadId: string | undefined;
  let active: { id?: string } | undefined;
  let pendingInputs = 0;
  let completed = false;
  let releaseSteer: (() => void) | undefined;
  let compacting: PromiseWithResolvers<void> | undefined;
  let tokens: number | undefined;
  let preTokens: number | undefined;
  const emit = (event: AgentEvent) => {
    if (!closed) handlers.onEvent(event);
  };
  const server = new CodexServer(env, cwd, {
    notify,
    failed: fail,
    async request(method, params, signal) {
      // Child threads do not inherit the parent agent's declaration privileges.
      if (!threadId || params.threadId !== threadId || closed) return;
      if (params.turnId != null && params.turnId !== active?.id) return;
      return handleRequest(cli, env, options, handlers, method, params, signal);
    },
  });

  function close() {
    if (closed) return;
    closed = true;
    releaseSteer?.();
    compacting?.resolve();
    server.close();
  }

  function fail(error: unknown) {
    if (closed) return;
    emit({ type: 'turn-end', ok: false, message: errorMessage(error) });
    close();
  }

  async function open() {
    await server.initialize();
    const settings = {
      cwd,
      model,
      developerInstructions: options.systemPrompt,
      sandbox,
      approvalPolicy: sandbox === NODE_MODE ? 'never' : 'on-request',
      config: { 'features.default_mode_request_user_input': true },
      approvalsReviewer: 'user',
    };
    const result = resumeSessionId
      ? await server.call('thread/resume', { ...settings, threadId: resumeSessionId, excludeTurns: true })
      : await server.call('thread/start', { ...settings, dynamicTools: [cliTool] });
    if (!isObject(result.thread) || typeof result.thread.id !== 'string' || !result.thread.id)
      throw new Error('Missing Codex session ID.');
    if (resumeSessionId && result.thread.id !== resumeSessionId)
      throw new Error('Could not open the requested Codex session.');
    if (result.model !== model) throw new Error(`Codex could not load the requested model (${model}).`);
    if (
      !isObject(result.sandbox) ||
      result.sandbox.type !== mode ||
      result.approvalPolicy !== settings.approvalPolicy ||
      result.approvalsReviewer !== 'user'
    )
      throw new Error(`Codex could not apply the requested permission mode (${sandbox}).`);
    threadId = result.thread.id;
    emit({ type: 'session', sessionId: threadId });
  }

  function notify(method: string, params: Fields) {
    if (closed || !threadId || params.threadId !== threadId) return;
    const { item, turn, tokenUsage } = params;
    switch (method) {
      case 'model/rerouted':
        return fail(`Stopped the run because Codex switched from the requested model ${model} to ${params.toModel}.`);
      case 'turn/started':
        if (active && isObject(turn) && typeof turn.id === 'string') active.id = turn.id;
        return;
      case 'turn/completed': {
        if (!active || !isObject(turn) || typeof turn.id !== 'string' || (active.id && turn.id !== active.id)) return;
        active = undefined;
        if (turn.status !== 'completed') {
          return fail(
            isObject(turn.error) && typeof turn.error.message === 'string'
              ? turn.error.message
              : `The Codex turn stopped (${turn.status}).`,
          );
        }
        if (compacting) {
          compacting.resolve();
          compacting = undefined;
        } else if (pendingInputs) {
          completed = true;
          releaseSteer?.();
        } else emit({ type: 'turn-end', ok: true });
        return;
      }
      case 'thread/tokenUsage/updated':
        if (!isObject(tokenUsage)) return;
        if (active?.id && params.turnId != null && params.turnId !== active.id) return;
        if (isObject(tokenUsage.total) && typeof tokenUsage.total.totalTokens === 'number') {
          emit({ type: 'session-tokens', total: tokenUsage.total.totalTokens });
        }
        if (isObject(tokenUsage.last) && typeof tokenUsage.last.totalTokens === 'number') {
          tokens = tokenUsage.last.totalTokens;
          emit({
            type: 'context',
            usedTokens: tokens,
            windowTokens: typeof tokenUsage.modelContextWindow === 'number' ? tokenUsage.modelContextWindow : null,
            model,
          });
        }
        return;
      case 'item/started':
      case 'item/completed':
        if (!isObject(item)) return;
        if (item.type === 'contextCompaction') {
          if (method === 'item/started') preTokens = tokens;
          else if (preTokens !== undefined)
            emit({ type: 'compact', preTokens, postTokens: tokens !== preTokens ? (tokens ?? null) : null });
        } else itemEvent(item, method === 'item/completed', emit);
    }
  }

  // The rejection may precede turn/completed. Only retry an explicitly refused input
  // after a successful completion, never after a timeout or an interrupted turn.
  function waitForSteerCompletion(error: unknown) {
    if (!(error instanceof CodexRequestError) || error.code !== -32600 || error.message !== 'no active turn to steer')
      throw error;
    if (completed || closed) return;
    return new Promise<void>((resolve) => {
      const timeout = setTimeout(() => fail(error), RPC_TIMEOUT_MS);
      releaseSteer = () => {
        clearTimeout(timeout);
        releaseSteer = undefined;
        resolve();
      };
    });
  }

  // Additional messages sent before receiving the start response are passed in order during the same turn.
  let queue = open().catch(fail);
  return {
    send(text) {
      // Count synchronously: completion can arrive before this queued callback or the steer response.
      pendingInputs++;
      queue = queue
        .then(async () => {
          if (closed) return;
          const input = [{ type: 'text', text, text_elements: [] }];
          if (active?.id) {
            try {
              await server.call('turn/steer', { threadId, input, expectedTurnId: active.id });
              pendingInputs--;
              if (completed && !pendingInputs) {
                completed = false;
                emit({ type: 'turn-end', ok: true });
              }
              return;
            } catch (error) {
              await waitForSteerCompletion(error);
              if (closed) return;
            }
          }
          pendingInputs--;
          if (completed) {
            completed = false;
            emit({ type: 'turn-continued' });
          }
          // Even if both response and completion notification arrive through the same buffer, the terminated turn
          // ID does not get revived.
          const current: { id?: string } = {};
          active = current;
          const { turn } = await server.call('turn/start', {
            threadId,
            input,
            model,
            ...(options.effort && { effort: options.effort }),
          });
          if (!isObject(turn) || typeof turn.id !== 'string') throw new Error('Missing Codex turn ID.');
          current.id = turn.id;
        })
        .catch(fail);
    },
    compact() {
      if (closed) return Promise.resolve();
      if (compacting) return compacting.promise;
      compacting = Promise.withResolvers<void>();
      const done = compacting.promise;
      queue = queue
        .then(async () => {
          if (closed) return;
          active = {};
          await server.call('thread/compact/start', { threadId });
          await done;
        })
        .catch(fail);
      return done;
    },
    interrupt() {
      if (!closed && threadId && active?.id)
        void server.call('turn/interrupt', { threadId, turnId: active.id }).catch(() => {});
    },
    close,
  };
}
