import type { Options, Query, SDKUserMessage } from '@anthropic-ai/claude-agent-sdk';
import { AgentUnavailableError } from '../adapter.js';
import { requireExecutable, type Env } from '../env.js';

export type QueryFn = (params: { prompt: AsyncIterable<SDKUserMessage>; options: Options }) => Query;

/** Ask the CLI for metadata without sending a message, launching MCP servers or saving a session. */
export async function probeClaude<T>(
  query: QueryFn,
  env: Env,
  read: (probe: Query) => Promise<T>,
  timeoutMessage: string,
  signal?: AbortSignal,
): Promise<T> {
  signal?.throwIfAborted();
  const executable = requireExecutable('claude', env);
  const input = new InputQueue<SDKUserMessage>();
  const abortController = new AbortController();
  const stopped = Promise.withResolvers<never>();
  const cancel = () => stopped.reject(signal?.reason);
  signal?.addEventListener('abort', cancel, { once: true });
  const timer = setTimeout(() => stopped.reject(new Error(timeoutMessage)), 30_000);
  try {
    const probe = query({
      prompt: input,
      options: {
        pathToClaudeCodeExecutable: executable,
        env,
        settingSources: ['user'],
        settings: { disableAllHooks: true },
        strictMcpConfig: true,
        persistSession: false,
        abortController,
      },
    });
    const account = await Promise.race([probe.accountInfo(), stopped.promise]);
    // External providers do not use Claude login. A claude.ai login reports no token source, and its email is missing
    // when the CLI has no cached account profile, so the subscription also counts as a login.
    if (
      account.apiProvider === 'firstParty' &&
      !account.email &&
      !account.subscriptionType &&
      ![account.tokenSource, account.apiKeySource].some((source) => source && source !== 'none')
    ) {
      // Report where the CLI looked for credentials, never the credentials themselves.
      const details = [
        `executable: ${executable}`,
        `tokenSource: ${account.tokenSource ?? 'missing'}`,
        `apiKeySource: ${account.apiKeySource ?? 'missing'}`,
        `CLAUDE_CONFIG_DIR: ${env.CLAUDE_CONFIG_DIR || 'not set'}`,
      ];
      throw new AgentUnavailableError(`Sign in to Claude Code. (${details.join(', ')})`, 'login-required');
    }
    return await Promise.race([read(probe), stopped.promise]);
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', cancel);
    input.close();
    abortController.abort();
  }
}

// Consumers use a single SDK. Messages arriving after read cessation or session closure are not received.
export class InputQueue<T> implements AsyncIterable<T> {
  private writer?: ReadableStreamDefaultController<T>;
  private readonly stream = new ReadableStream<T>({
    start: (writer) => {
      this.writer = writer;
    },
    cancel: () => {
      this.writer = undefined;
    },
  });

  push(item: T) {
    this.writer?.enqueue(item);
  }
  close() {
    this.writer?.close();
    this.writer = undefined;
  }
  [Symbol.asyncIterator]() {
    return this.stream[Symbol.asyncIterator]();
  }
}
