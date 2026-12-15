import type { SDKUserMessage } from '@anthropic-ai/claude-agent-sdk';
import { AgentUnavailableError, type Option } from '../adapter.js';
import { requireExecutable, type Env } from '../env.js';
import { InputQueue, type QueryFn } from './query.js';

const LIST_TIMEOUT_MS = 30_000;

export function createModelList(query: QueryFn, env: Env): () => Promise<Option[]> {
  let models: Promise<Option[]> | null = null;
  return () => {
    models ??= listModels(query, env).finally(() => {
      models = null;
    });
    return models;
  };
}

/**
 * The model list is included in the initialize response sent and received by the SDK immediately when the process
 * starts, so reading it without sending a user message prevents the turn from starting (no usage is consumed).
 * User settings reflect both the selected model and provider, and the MCP server is not launched, with no session
 * record kept.
 */
async function listModels(query: QueryFn, env: Env): Promise<Option[]> {
  const executable = requireExecutable('claude', env);

  const input = new InputQueue<SDKUserMessage>();
  const abortController = new AbortController();
  try {
    const probe = query({
      prompt: input,
      options: {
        pathToClaudeCodeExecutable: executable,
        env,
        settingSources: ['user'],
        strictMcpConfig: true,
        persistSession: false,
        abortController,
      },
    });
    const [models, account] = await withTimeout(
      Promise.all([probe.supportedModels(), probe.accountInfo()]),
      LIST_TIMEOUT_MS,
    );
    // External providers do not use Claude login. Account information is not exposed to the client.
    if (
      account.apiProvider === 'firstParty' &&
      !account.email &&
      ![account.tokenSource, account.apiKeySource].some((source) => source && source !== 'none')
    ) {
      throw new AgentUnavailableError('Sign in to Claude Code.', 'login-required');
    }
    return models
      .filter(({ value }) => value !== 'default' && value.trim())
      .map(({ value, displayName }) => ({ id: value, label: displayName }));
  } finally {
    input.close();
    abortController.abort();
  }
}

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error('Claude Code did not return a model list.')), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}
