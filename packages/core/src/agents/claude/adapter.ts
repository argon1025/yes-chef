import { errorMessage } from '../../errors.js';
import { z } from 'zod';
import { randomUUID, type UUID } from 'node:crypto';
import {
  query as sdkQuery,
  type EffortLevel,
  type HookCallback,
  type PermissionMode,
  type Query,
  type SDKMessage,
  type SDKUserMessage,
} from '@anthropic-ai/claude-agent-sdk';
import {
  AgentUnavailableError,
  type AgentAdapter,
  type AgentRun,
  type Handlers,
  type Option,
  type StartOptions,
} from '../adapter.js';
import { isCliCall, nodeAccess } from './declaration.js';
import { requireExecutable, mergeEnv, type Env } from '../env.js';
import { ContextMeter, sessionTokensOf, toAgentEvents } from './events.js';
import { InputQueue, type QueryFn } from './query.js';
import { createModelList } from './models.js';
import { readUsage } from './usage.js';
import { SubagentTracker } from './subagents.js';

const questionsSchema = z
  .array(
    z.object({
      header: z.string(),
      question: z.string().min(1),
      options: z.array(z.object({ label: z.string().min(1), description: z.string(), preview: z.string().optional() })),
      multiSelect: z.boolean().optional(),
    }),
  )
  .min(1);

const DENY_MESSAGE = 'Denied by the user';

interface ClaudeAdapterOptions {
  query?: QueryFn;
  env?: NodeJS.ProcessEnv;
}

const DEFAULT_PERMISSION_MODE: PermissionMode = 'auto';
const NODE_MODE = 'bypassPermissions' satisfies PermissionMode;

const PERMISSION_MODE_LABELS: Record<PermissionMode, string> = {
  auto: 'Auto',
  default: 'Ask',
  acceptEdits: 'Accept edits',
  plan: 'Plan',
  dontAsk: "Don't ask",
  bypassPermissions: 'Bypass permissions',
};

export function createClaudeAdapter(options: ClaudeAdapterOptions = {}): AgentAdapter {
  const query = options.query ?? sdkQuery;
  const env = options.env ?? process.env;

  return {
    id: 'claude',
    name: 'Claude',
    nodeDefaultPermission: NODE_MODE,
    supports: { compact: true, stopHook: true },
    models: createModelList(query, env),
    usage: (signal) => readUsage(query, env, signal),
    permissionModes: () =>
      Object.entries(PERMISSION_MODE_LABELS).map(([id, label]): Option =>
        id === DEFAULT_PERMISSION_MODE ? { id, label, default: true } : { id, label },
      ),
    start: (startOptions, handlers) => start(query, env, startOptions, handlers),
  };
}

function start(query: QueryFn, baseEnv: Env, options: StartOptions, handlers: Handlers): AgentRun {
  const env = mergeEnv(baseEnv, options.env);
  const executable = requireExecutable('claude', env);

  const input = new InputQueue<SDKUserMessage>();
  const abortController = new AbortController();
  const permissionMode = (options.permissionMode ?? DEFAULT_PERMISSION_MODE) as PermissionMode;
  if (!options.model?.trim() || options.model === 'default') throw new AgentUnavailableError('Specify a model.');
  let running: Query;
  try {
    running = query({
      prompt: input,
      options: {
        cwd: options.cwd,
        env,
        pathToClaudeCodeExecutable: executable,
        // Load the user's existing settings, CLAUDE.md, and skills unchanged.
        settingSources: ['user', 'project', 'local'],
        systemPrompt: { type: 'preset', preset: 'claude_code', append: options.systemPrompt },
        permissionMode,
        // Passes additional SDK options only in bypass mode
        ...(permissionMode === NODE_MODE ? { allowDangerouslySkipPermissions: true } : {}),
        model: options.model,
        ...(options.effort && { effort: options.effort as EffortLevel }),
        ...(options.resumeSessionId ? { resume: options.resumeSessionId } : {}),
        abortController,
        canUseTool: async (tool, input, { signal, agentID }) => {
          if (tool === 'AskUserQuestion') {
            const parsed = questionsSchema.safeParse(input.questions);
            if (!parsed.success || new Set(parsed.data.map((q) => q.question)).size !== parsed.data.length)
              return { behavior: 'deny', message: 'Invalid or duplicate questions' };
            const questions = parsed.data.map((q) => ({ ...q, allowCustom: true }));
            const reply = await handlers.onQuestion({ id: randomUUID(), tool, questions, signal });
            if (!reply) return { behavior: 'deny', message: options.denyMessage ?? DENY_MESSAGE };
            const answers = Object.fromEntries(questions.map((q, i) => [q.question, reply[i]!.join(', ')]));
            return { behavior: 'allow', updatedInput: { ...input, answers } };
          }
          const allow =
            autoAllowReason(tool, input, options, agentID) !== null ||
            (await handlers.onApproval({ id: randomUUID(), tool, input, signal }));
          return allow
            ? { behavior: 'allow', updatedInput: input }
            : { behavior: 'deny', message: options.denyMessage ?? DENY_MESSAGE };
        },
        hooks: {
          PreToolUse: [{ matcher: 'Bash', hooks: [declarationHook(options)] }],
          Stop: [{ hooks: [stopHook(handlers)] }],
        },
      },
    });
  } catch (error) {
    throw new AgentUnavailableError(errorMessage(error));
  }

  let ended = false;
  let latestMessage: UUID | undefined;
  let tracksBatches = false;
  const waiting: string[] = [];
  let compaction: { id: UUID; promise: Promise<void>; resolve: () => void } | null = null;

  const finish = (message: string | null) => {
    input.close();
    ended = true;
    compaction?.resolve();
    compaction = null;
    handlers.onEvent({ type: 'closed', message });
  };

  function submit(text: string) {
    latestMessage = randomUUID();
    input.push(userMessage(text, latestMessage));
  }

  const handleInput = (result: SDKMessage): boolean => {
    // Older CLIs do not identify the inputs consumed by a turn. Serialize until we see batch IDs.
    if (
      result.type === 'assistant' &&
      !tracksBatches &&
      latestMessage &&
      result.user_message_uuids?.includes(latestMessage)
    ) {
      tracksBatches = true;
      for (const text of waiting.splice(0)) submit(text);
    }
    if (result.type !== 'result') return false;
    const total = sessionTokensOf(result);
    if (total !== undefined) handlers.onEvent({ type: 'session-tokens', total });
    const ids = result.user_message_uuids ?? (result.user_message_uuid ? [result.user_message_uuid] : []);
    if (compaction && (!ids.length || ids.includes(compaction.id))) {
      compaction.resolve();
      compaction = null;
      return true;
    }
    // Claude can fold several messages into one turn or start another turn after this result.
    // Closing on an earlier success aborts the queued response. Never replay input already sent to the SDK.
    if (result.subtype === 'success' && !result.is_error) {
      const next = waiting.shift();
      if (next !== undefined) submit(next);
      if (next !== undefined || (latestMessage && ids.length && !ids.includes(latestMessage))) {
        handlers.onEvent({ type: 'turn-continued' });
        return true;
      }
    }
    latestMessage = undefined;
    return false;
  };

  void pump(running, handlers, handleInput).then(
    () => finish(null),
    (error: unknown) => finish(abortController.signal.aborted ? null : errorMessage(error)),
  );

  return {
    send(text) {
      if (latestMessage && !tracksBatches) waiting.push(text);
      else submit(text);
    },
    compact() {
      if (compaction) return compaction.promise;
      if (abortController.signal.aborted || ended) return Promise.resolve();
      const { promise, resolve } = Promise.withResolvers<void>();
      compaction = { id: randomUUID(), promise, resolve };
      // The input entered by the user is equivalent to a command. Upon completion, it returns the compact boundary
      // and the resulting message
      input.push(userMessage('/compact', compaction.id));
      return promise;
    },
    interrupt() {
      // The system can still be invoked even when no turn is pending, and failures are ignored
      running.interrupt().catch(() => {});
    },
    close() {
      if (abortController.signal.aborted) return;
      input.close();
      abortController.abort();
    },
  };
}

/**
 * Allow declarations, node discovery and standalone assistant `yes-chef` commands in every permission mode. The SDK skips
 * `canUseTool` in `dontAsk` mode, which would prevent nodes from declaring their result.
 */
function declarationHook(options: StartOptions): HookCallback {
  return async (input) => {
    if (input.hook_event_name !== 'PreToolUse') return {};
    const reason = autoAllowReason(input.tool_name, input.tool_input, options, input.agent_id);
    if (reason === null) return {};
    return {
      hookSpecificOutput: {
        hookEventName: 'PreToolUse',
        permissionDecision: 'allow',
        permissionDecisionReason: reason,
      },
    };
  };
}

function autoAllowReason(tool: string, input: unknown, options: StartOptions, agentId?: string): string | null {
  // The SDK can request approval from any path. Automatic allowance applies only to the main agent.
  if (agentId !== undefined) return null;
  const access = nodeAccess(tool, input, options.env);
  if (access === 'declare') return 'yes-chef declaration';
  if (access === 'read' || (options.allowCli && isCliCall(tool, input))) return 'yes-chef command';
  return null;
}

// The engine determines retry count independently of the `stop_hook_active` status.
function stopHook(handlers: Handlers): HookCallback {
  return async (input) => {
    // A subagent stopping does not end the parent node’s turn.
    if (input.hook_event_name !== 'Stop' || input.agent_id !== undefined) {
      return {};
    }
    const reason = handlers.onStop();
    return reason === null ? {} : { decision: 'block', reason };
  };
}

function userMessage(text: string, uuid: UUID): SDKUserMessage {
  return { type: 'user', message: { role: 'user', content: text }, parent_tool_use_id: null, session_id: '', uuid };
}

async function pump(running: Query, handlers: Handlers, handleInput: (message: SDKMessage) => boolean): Promise<void> {
  let sessionId: string | null = null;
  const subagents = new SubagentTracker();
  const meter = new ContextMeter();
  let askedEarly = false;

  // The window size and exact usage must be confirmed with Claude Code.
  const askContext = async () => {
    try {
      const report = await running.getContextUsage({ detail: 'summary' });
      handlers.onEvent(meter.fromReport(report));
    } catch {
      // If a version fails to respond, only the usage specified in the response is included.
    }
  };

  for await (const message of running) {
    const messageSessionId =
      'session_id' in message && typeof message.session_id === 'string' ? message.session_id : null;
    if (messageSessionId && messageSessionId !== sessionId) {
      sessionId = messageSessionId;
      handlers.onEvent({ type: 'session', sessionId });
    }

    if (!handleInput(message)) {
      for (const event of toAgentEvents(message)) handlers.onEvent(event);
    }

    const isMainResponse = message.type === 'assistant' && message.parent_tool_use_id === null;
    // Ignore failures to load optional subagent and context information.
    try {
      for (const agent of subagents.read(message)) {
        handlers.onEvent({ type: 'subagent', agent });
      }
      if (isMainResponse) {
        const context = meter.fromResponse(message.message);
        if (context) handlers.onEvent(context);
      }
    } catch {
      // Messages of unknown format are skipped.
    }
    // Prompted every time a turn ends, and also once in the first response to detect window size early.
    if (message.type === 'result' || (isMainResponse && !askedEarly)) {
      askedEarly = true;
      void askContext();
    }
  }
}
