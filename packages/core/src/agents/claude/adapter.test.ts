import { chmodSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import type {
  HookCallback,
  HookInput,
  ModelInfo,
  Options,
  Query,
  SDKMessage,
  SDKUserMessage,
} from '@anthropic-ai/claude-agent-sdk';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  AgentUnavailableError,
  type AgentEvent,
  type Approval,
  type Handlers,
  type StartOptions,
} from '../adapter.js';
import { createClaudeAdapter } from './adapter.js';
import { InputQueue, type QueryFn } from './query.js';

const sdk = (message: unknown) => message as SDKMessage;

const CLAUDE = process.platform === 'win32' ? 'claude.exe' : 'claude';

/** A single execution file for `claude` placed in a temporary folder */
function binDirWithClaude(): string {
  const dir = mkdtempSync(join(tmpdir(), 'yes-chef-bin-'));
  writeFileSync(join(dir, CLAUDE), '#!/bin/sh\n');
  chmodSync(join(dir, CLAUDE), 0o755);
  return dir;
}

interface FakeQueryOptions {
  getContextUsage?: () => Promise<unknown>;
  usage?: (options: { skipBehaviors: boolean }) => Promise<unknown>;
  interrupt?: () => Promise<unknown>;
  account?: {
    apiProvider: string;
    tokenSource?: string;
    apiKeySource?: string;
    subscriptionType?: string;
  };
  supportedModels?: () => Promise<ModelInfo[]>;
  /** Throws an exception if a value is present, as the SDK cannot start. */
  startError?: Error;
}

/**
 * A fake `query` that directly sends SDK messages for testing. The message placed in `output` becomes the message
 * the SDK produces, and if an `Error` is included, the process terminates with an error.
 */
function setup(env: NodeJS.ProcessEnv = {}, fake: FakeQueryOptions = {}) {
  const bin = binDirWithClaude();
  const output = new InputQueue<SDKMessage | Error>();
  const received: SDKUserMessage[] = [];
  const calls: Options[] = [];
  const state = { interrupts: 0, promptEnded: false };

  const query: QueryFn = ({ prompt, options }) => {
    if (fake.startError) throw fake.startError;
    calls.push(options);
    void (async () => {
      for await (const message of prompt) received.push(message);
      state.promptEnded = true;
    })();
    async function* messages() {
      for await (const item of output) {
        if (item instanceof Error) throw item;
        yield item;
      }
    }
    return Object.assign(messages(), {
      interrupt: async () => {
        state.interrupts++;
        return fake.interrupt?.();
      },
      ...(fake.getContextUsage
        ? { getContextUsage: fake.getContextUsage }
        : {}),
      usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET: fake.usage,
      accountInfo: async () =>
        fake.account ?? { apiProvider: 'firstParty', tokenSource: 'oauth' },
      ...(fake.supportedModels
        ? { supportedModels: fake.supportedModels }
        : {}),
    }) as unknown as Query;
  };

  const adapter = createClaudeAdapter({
    query,
    env: { PATH: bin, HOME: '/home/me', ...env },
  });

  const events: AgentEvent[] = [];
  const approvals: Approval[] = [];
  const onQuestion = vi.fn<Handlers['onQuestion']>().mockResolvedValue(null);
  const stops: string[] = [];
  let approvalAnswer = true;
  let stopAnswer: string | null = null;

  const start = (options: Partial<StartOptions> = {}) =>
    adapter.start(
      {
        cwd: '/data/workflows/w/tasks/task_1/workspace',
        env: {},
        model: 'opus',
        systemPrompt: '# Declaration rules',
        ...options,
      },
      {
        onEvent: (event) => events.push(event),
        onQuestion,
        onApproval: async (request) => {
          approvals.push(request);
          return approvalAnswer;
        },
        onStop: () => {
          stops.push('stop');
          return stopAnswer;
        },
      },
    );

  return {
    adapter,
    onQuestion,
    bin,
    output,
    received,
    calls,
    state,
    events,
    approvals,
    stops,
    start,
    /** The most recent options passed to the SDK */
    get options(): Options {
      const options = calls.at(-1);
      if (!options) throw new Error('SDK was never called');
      return options;
    },
    answerApprovals(allow: boolean) {
      approvalAnswer = allow;
    },
    answerStops(answer: string | null) {
      stopAnswer = answer;
    },
  };
}

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

/** Input passed to the SDK's Stop hook when the main thread attempts to pause */
const stopInput = (extra: Record<string, unknown> = {}) =>
  ({
    hook_event_name: 'Stop',
    session_id: 's-9',
    transcript_path: '/home/me/.claude/projects/x/s-9.jsonl',
    cwd: '/data/workflows/w/tasks/task_1/workspace',
    stop_hook_active: false,
    ...extra,
  }) as HookInput;

function stopHookOf(options: Options): HookCallback {
  const hook = options.hooks?.Stop?.[0]?.hooks[0];
  if (!hook) throw new Error('Missing Stop hook');
  return hook;
}

const runHook = (hook: HookCallback, input: HookInput) =>
  hook(input, undefined, { signal: new AbortController().signal });

afterEach(() => {
  vi.useRealTimers();
});

describe('createClaudeAdapter', () => {
  it("returns Claude adapter's ID name and supported features", () => {
    const { adapter } = setup();

    expect(adapter.id).toBe('claude');
    expect(adapter.name).toBe('Claude');
    expect(adapter.supports).toEqual({ compact: true, stopHook: true });
  });
});

describe('start', () => {
  it('runs claude from task folder with user settings appending text to default system prompt', () => {
    const t = setup();

    t.start();

    expect(t.options).toMatchObject({
      pathToClaudeCodeExecutable: join(t.bin, CLAUDE),
      cwd: '/data/workflows/w/tasks/task_1/workspace',
      settingSources: ['user', 'project', 'local'],
      systemPrompt: {
        type: 'preset',
        preset: 'claude_code',
        append: '# Declaration rules',
      },
    });
    expect(t.options).not.toHaveProperty('additionalDirectories');
  });

  it('runs with auto if permission mode is omitted', () => {
    const t = setup();

    t.start();

    expect(t.options.permissionMode).toBe('auto');
    expect(t.options).not.toHaveProperty('effort');
    expect(t.options.model).toBe('opus');
    expect(t.options).not.toHaveProperty('resume');
    expect(t.options).not.toHaveProperty('allowDangerouslySkipPermissions');
  });

  it('passes selected model and permission mode directly, rejects default', () => {
    const t = setup();

    t.start({ model: 'sonnet', permissionMode: 'plan', effort: 'high' });
    expect(t.options).toMatchObject({
      model: 'sonnet',
      effort: 'high',
      permissionMode: 'plan',
    });

    expect(() => t.start({ model: 'default' })).toThrow('model');
  });

  it('when skipping permission confirmation, passes SDK-required consent options too', () => {
    const t = setup();

    t.start({ permissionMode: 'bypassPermissions' });

    expect(t.options).toMatchObject({
      permissionMode: 'bypassPermissions',
      allowDangerouslySkipPermissions: true,
    });
  });

  it('if session ID is provided, continues with that session', () => {
    const t = setup();

    t.start({ resumeSessionId: 's-1', effort: 'xhigh' });

    expect(t.options.resume).toBe('s-1');
    expect(t.options.effort).toBe('xhigh');
  });

  it('adds node environment variables to process environment variables', () => {
    const t = setup({ ANTHROPIC_MODEL: 'kept' });
    const path = `/opt/yes-chef/bin${delimiter}${t.bin}`;

    t.start({ env: { PATH: path, YES_CHEF_RUN: 'run_1' } });

    expect(t.options.env).toEqual({
      PATH: path,
      HOME: '/home/me',
      ANTHROPIC_MODEL: 'kept',
      YES_CHEF_RUN: 'run_1',
    });
  });

  it('overrides PATH case-insensitively with one entry and looks for claude in that PATH', () => {
    const t = setup({ PATH: undefined, Path: '/usr/bin' });
    const path = `/opt/yes-chef/bin${delimiter}${t.bin}`;

    t.start({ env: { PATH: path } });

    expect(t.options.env).toEqual({ HOME: '/home/me', PATH: path });
    expect(t.options.pathToClaudeCodeExecutable).toBe(join(t.bin, CLAUDE));
  });

  it('if claude not found in PATH, does not run and throws AgentUnavailableError', () => {
    const t = setup();
    const empty = mkdtempSync(join(tmpdir(), 'yes-chef-empty-'));

    const start = () => t.start({ env: { PATH: empty } });

    expect(start).toThrowError(AgentUnavailableError);
    expect(start).toThrowError('Could not find the claude executable');
    expect(t.calls).toEqual([]);
  });

  it('returns AgentUnavailableError if SDK cannot spawn the process', () => {
    const t = setup({}, { startError: new Error('spawn EACCES') });

    const start = () => t.start();

    expect(start).toThrowError(AgentUnavailableError);
    expect(start).toThrowError('spawn EACCES');
  });
});

describe('emits an event', () => {
  it('reports cumulative model usage including cache reads and writes without counting thinking twice', async () => {
    const t = setup();
    t.start();
    const usage = {
      inputTokens: 10,
      outputTokens: 20,
      thinkingTokens: 5,
      cacheReadInputTokens: 1_000,
      cacheCreationInputTokens: 300,
    };
    t.output.push(
      sdk({
        type: 'result',
        subtype: 'success',
        is_error: false,
        usage: { input_tokens: 7, output_tokens: 1 },
        modelUsage: { main: usage, other: { ...usage, inputTokens: 50 } },
      }),
    );
    t.output.push(
      sdk({
        type: 'result',
        subtype: 'error_during_execution',
        errors: ['Failed'],
        modelUsage: { main: usage },
      }),
    );
    await tick();
    expect(t.events).toEqual([
      { type: 'session-tokens', total: 2_700 },
      { type: 'turn-end', ok: true },
      { type: 'session-tokens', total: 1_330 },
      { type: 'turn-end', ok: false, message: 'Failed' },
    ]);
  });

  it('ignores missing or invalid totals without interrupting the result', async () => {
    const t = setup();
    t.start();
    for (const modelUsage of [
      {},
      { main: { inputTokens: -1, outputTokens: 42 } },
    ]) {
      t.output.push(sdk({ type: 'result', subtype: 'success', modelUsage }));
    }
    await tick();
    expect(t.events).toEqual([
      { type: 'turn-end', ok: true },
      { type: 'turn-end', ok: true },
    ]);
  });

  it('notifies session ID, converts message to event, and emits closed upon completion', async () => {
    const t = setup();
    t.start();

    t.output.push(sdk({ type: 'system', subtype: 'init', session_id: 's-9' }));
    t.output.push(
      sdk({
        type: 'assistant',
        parent_tool_use_id: null,
        session_id: 's-9',
        message: { content: [{ type: 'text', text: 'Hello' }] },
      }),
    );
    t.output.push(
      sdk({
        type: 'result',
        subtype: 'success',
        is_error: false,
        session_id: 's-9',
      }),
    );
    t.output.close();
    await tick();

    expect(t.events).toEqual([
      { type: 'session', sessionId: 's-9' },
      { type: 'text', text: 'Hello' },
      { type: 'turn-end', ok: true },
      { type: 'closed', message: null },
    ]);
  });

  it('emits closed with reason if process terminates due to error', async () => {
    const t = setup();
    t.start();

    t.output.push(new Error('Claude Code process exited with code 1'));
    await tick();

    expect(t.events).toEqual([
      { type: 'closed', message: 'Claude Code process exited with code 1' },
    ]);
  });

  it('emits subagent event on subagent start and end', async () => {
    const t = setup();
    t.start();

    t.output.push(
      sdk({
        type: 'system',
        subtype: 'task_started',
        task_id: 'a-1',
        tool_use_id: 'tool-a-1',
        description: 'test run',
        subagent_type: 'general-purpose',
        task_type: 'local_agent',
      }),
    );
    t.output.push(
      sdk({
        type: 'system',
        subtype: 'task_notification',
        task_id: 'a-1',
        status: 'completed',
        usage: { total_tokens: 100, tool_uses: 2, duration_ms: 30 },
      }),
    );
    await tick();

    expect(t.events).toEqual([
      {
        type: 'subagent',
        agent: {
          id: 'a-1',
          parentId: null,
          title: 'test run',
          kind: 'general-purpose',
          model: null,
          status: 'running',
          tokens: null,
          toolUses: null,
          durationMs: null,
        },
      },
      {
        type: 'subagent',
        agent: expect.objectContaining({
          id: 'a-1',
          status: 'done',
          tokens: 100,
          toolUses: 2,
          durationMs: 30,
        }),
      },
    ]);
  });
});

const REPORT = {
  totalTokens: 84_000,
  maxTokens: 1_000_000,
  rawMaxTokens: 200_000,
  percentage: 42,
  model: 'claude-opus-5-5',
};

const response = (
  usage: Record<string, number>,
  parent: string | null = null,
) =>
  sdk({
    type: 'assistant',
    parent_tool_use_id: parent,
    session_id: 's-9',
    message: {
      model: 'claude-opus-5-5',
      usage,
      content: [{ type: 'text', text: 'text' }],
    },
  });

describe('tracks context usage', () => {
  it('emits window size to Claude Code on first response and each turn end', async () => {
    let asked = 0;
    const t = setup(
      {},
      {
        getContextUsage: async () => {
          asked++;
          return REPORT;
        },
      },
    );
    t.start();

    t.output.push(response({ input_tokens: 80_000, output_tokens: 100 }));
    t.output.push(response({ input_tokens: 83_000, output_tokens: 100 }));
    await tick();
    expect(asked).toBe(1);

    t.output.push(sdk({ type: 'result', subtype: 'success', is_error: false }));
    await tick();

    expect(asked).toBe(2);
    expect(t.events.at(-1)).toEqual({
      type: 'context',
      usedTokens: 84_000,
      windowTokens: 200_000,
      model: 'claude-opus-5-5',
    });
  });

  it('emits only usage if Claude Code fails to respond', async () => {
    const t = setup(
      {},
      {
        getContextUsage: async () => {
          throw new Error('unsupported');
        },
      },
    );
    t.start();

    t.output.push(response({ input_tokens: 5_000, output_tokens: 100 }));
    t.output.push(sdk({ type: 'result', subtype: 'success', is_error: false }));
    await tick();

    expect(t.events).toEqual([
      { type: 'session', sessionId: 's-9' },
      { type: 'text', text: 'text' },
      {
        type: 'context',
        usedTokens: 5_100,
        windowTokens: null,
        model: 'claude-opus-5-5',
      },
      { type: 'turn-end', ok: true },
    ]);
  });

  it('does not track subagent responses', async () => {
    const t = setup();
    t.start();

    t.output.push(
      response({ input_tokens: 9_000, output_tokens: 10 }, 'tool-1'),
    );
    await tick();

    expect(t.events.filter((event) => event.type === 'context')).toEqual([]);
  });
});

describe('receives user question', () => {
  it.each(['auto', 'bypassPermissions'])(
    'returns conversation response without general approval in %s',
    async (permissionMode) => {
      const t = setup();
      expect(t.adapter.nodeDefaultPermission).toBe('bypassPermissions');
      t.start({ permissionMode });
      const options = [
        { label: 'A', description: 'first' },
        { label: 'B', description: 'second' },
      ];
      const questions = [
        {
          header: 'model',
          question: 'Which model?',
          options,
          multiSelect: false,
        },
        {
          header: 'Target',
          question: 'Which item?',
          options,
          multiSelect: true,
        },
      ];
      const context = {
        signal: new AbortController().signal,
        toolUseID: 'q',
        requestId: 'q',
      };
      t.onQuestion.mockResolvedValueOnce([['Custom'], ['A', 'B']]);
      const answer = await t.options.canUseTool!(
        'AskUserQuestion',
        { questions },
        context,
      );
      expect(t.approvals).toEqual([]);
      expect(t.onQuestion).toHaveBeenCalledWith(
        expect.objectContaining({
          tool: 'AskUserQuestion',
          questions: questions.map((q) => ({ ...q, allowCustom: true })),
          signal: context.signal,
        }),
      );
      expect(answer).toEqual({
        behavior: 'allow',
        updatedInput: {
          questions,
          answers: { 'Which model?': 'Custom', 'Which item?': 'A, B' },
        },
      });
      await expect(
        t.options.canUseTool!('AskUserQuestion', { questions }, context),
      ).resolves.toMatchObject({ behavior: 'deny' });
      await expect(
        t.options.canUseTool!('AskUserQuestion', { questions: [] }, context),
      ).resolves.toMatchObject({ behavior: 'deny' });
    },
  );
});

describe('approves', () => {
  it('passes approval request and returns input as is on allow, with reason on deny', async () => {
    const t = setup();
    t.start();
    const canUseTool = t.options.canUseTool!;
    const signal = new AbortController().signal;
    const context = { signal, toolUseID: 'tool-1', requestId: 'request-1' };
    const input = { command: 'git push' };

    const allowed = await canUseTool('Bash', input, context);
    t.answerApprovals(false);
    const denied = await canUseTool('Bash', input, context);

    expect(t.approvals[0]).toMatchObject({ tool: 'Bash', input, signal });
    expect(t.approvals[0]!.id).not.toBe(t.approvals[1]!.id);
    expect(allowed).toEqual({ behavior: 'allow', updatedInput: input });
    expect(denied).toEqual({ behavior: 'deny', message: 'Denied by the user' });
  });

  it('when receives text for rejection, rejects using that text', async () => {
    const t = setup();
    t.start({ denyMessage: 'The user denied this tool use.' });
    t.answerApprovals(false);
    const signal = new AbortController().signal;

    const denied = await t.options.canUseTool!(
      'Bash',
      { command: 'git push' },
      { signal, toolUseID: 'tool-1', requestId: 'request-1' },
    );

    expect(denied).toEqual({
      behavior: 'deny',
      message: 'The user denied this tool use.',
    });
  });

  it.each(['yes-chef ask', 'yes-chef workflows'])(
    '%s agent in subagent does not auto-approve even in canUseTool',
    async (command) => {
      const t = setup();
      t.start({ allowCli: true });
      t.answerApprovals(false);
      const input = { command };
      const result = await t.options.canUseTool!('Bash', input, {
        agentID: 'sub-1',
        signal: new AbortController().signal,
        toolUseID: 'id',
        requestId: 'req',
      });
      expect(result).toMatchObject({ behavior: 'deny' });
      expect(t.approvals).toHaveLength(1);
      expect(t.approvals[0]).toMatchObject({ tool: 'Bash', input });
    },
  );

  it('allows declarative command without asking user', async () => {
    const t = setup();
    t.start();
    const canUseTool = t.options.canUseTool!;
    const signal = new AbortController().signal;
    const context = { signal, toolUseID: 'tool-1', requestId: 'request-1' };
    const input = { command: "yes-chef done <<'EOF'\nResult\nEOF" };
    t.answerApprovals(false);

    const answer = await canUseTool('Bash', input, context);

    expect(answer).toEqual({ behavior: 'allow', updatedInput: input });
    expect(t.approvals).toEqual([]);
  });

  it('allows a standalone yes-chef command without asking the user in an assistant conversation', async () => {
    const t = setup();
    t.start({ allowCli: true });
    const canUseTool = t.options.canUseTool!;
    const signal = new AbortController().signal;
    const context = { signal, toolUseID: 'tool-1', requestId: 'request-1' };
    const input = { command: "yes-chef workflow save <<'EOF'\n{}\nEOF" };
    t.answerApprovals(false);

    const answer = await canUseTool('Bash', input, context);
    const other = await canUseTool(
      'Bash',
      { command: 'yes-chef workflows | sh' },
      context,
    );

    expect(answer).toEqual({ behavior: 'allow', updatedInput: input });
    expect(other).toMatchObject({ behavior: 'deny' });
    expect(t.approvals).toHaveLength(1);
  });

  it('prompts user for yes-chef command in node task as usual', async () => {
    const t = setup();
    t.start();
    const signal = new AbortController().signal;
    t.answerApprovals(false);

    const answer = await t.options.canUseTool!(
      'Bash',
      { command: 'yes-chef workflows' },
      { signal, toolUseID: 'tool-1', requestId: 'request-1' },
    );

    expect(answer).toMatchObject({ behavior: 'deny' });
    expect(t.approvals).toHaveLength(1);
  });
});

const preToolInput = (command: string, extra: Record<string, unknown> = {}) =>
  ({
    hook_event_name: 'PreToolUse',
    session_id: 's-9',
    transcript_path: '/home/me/.claude/projects/x/s-9.jsonl',
    cwd: '/data/workflows/w/tasks/task_1/workspace',
    tool_name: 'Bash',
    tool_input: { command },
    tool_use_id: 'tool-1',
    ...extra,
  }) as HookInput;

function preToolHookOf(options: Options): HookCallback {
  const hook = options.hooks?.PreToolUse?.[0]?.hooks[0];
  if (!hook) throw new Error('Missing PreToolUse hook');
  return hook;
}

describe('before tool usage hook', () => {
  it('does not grant task discovery to list collectors', async () => {
    const t = setup();
    t.start({ env: { YES_CHEF_RUN_KIND: 'list' } });
    const hook = preToolHookOf(t.options);
    for (const command of ['yes-chef help done', 'yes-chef done']) {
      expect(await runHook(hook, preToolInput(command))).toMatchObject({
        hookSpecificOutput: { permissionDecision: 'allow' },
      });
    }
    for (const command of [
      'yes-chef context',
      'yes-chef help context',
      'yes-chef task',
      'yes-chef ask',
    ]) {
      expect(await runHook(hook, preToolInput(command))).toEqual({});
    }
  });

  it('allows only standalone node help and context reads for the main agent', async () => {
    const t = setup();
    t.start();
    const hook = preToolHookOf(t.options);
    for (const command of [
      'yes-chef help',
      'yes-chef help done',
      'yes-chef -h',
      'yes-chef --help',
      'yes-chef context',
      'yes-chef context --map',
      'yes-chef context --output',
      'yes-chef task --round 2',
    ]) {
      expect(await runHook(hook, preToolInput(command))).toMatchObject({
        hookSpecificOutput: { permissionDecision: 'allow' },
      });
      expect(
        await runHook(hook, preToolInput(command, { agent_id: 'sub-1' })),
      ).toEqual({});
    }
    for (const command of [
      'yes-chef task',
      'yes-chef task --result plan',
      'yes-chef task --round 0',
      'yes-chef task --round 1;echo bad',
      'yes-chef task --round 2 extra',
      'yes-chef help workflow',
      'yes-chef context --map --output',
      'yes-chef context --unknown',
      'yes-chef context | cat',
      'yes-chef help > file',
      'yes-chef context\necho more',
      'yes-chef context && echo more',
      'yes-chef help $(echo task)',
    ]) {
      expect(await runHook(hook, preToolInput(command))).toEqual({});
    }
  });

  it('allows declarative command without approval prompting', async () => {
    const t = setup();
    t.start();

    const output = await runHook(
      preToolHookOf(t.options),
      preToolInput("yes-chef done <<'EOF'\nResult\nEOF"),
    );

    expect(output).toEqual({
      hookSpecificOutput: {
        hookEventName: 'PreToolUse',
        permissionDecision: 'allow',
        permissionDecisionReason: 'yes-chef declaration',
      },
    });
  });

  it('keeps permission mode as set', async () => {
    const t = setup();
    t.start();
    const hook = preToolHookOf(t.options);

    expect(await runHook(hook, preToolInput('git push'))).toEqual({});
    expect(await runHook(hook, preToolInput('yes-chef ask; rm -rf ~'))).toEqual(
      {},
    );
  });

  it('allows a standalone yes-chef command through the PreToolUse hook in an assistant conversation', async () => {
    const t = setup();
    t.start({ allowCli: true });
    const hook = preToolHookOf(t.options);

    expect(
      await runHook(hook, preToolInput('yes-chef workflow validate < w.json')),
    ).toEqual({
      hookSpecificOutput: {
        hookEventName: 'PreToolUse',
        permissionDecision: 'allow',
        permissionDecisionReason: 'yes-chef command',
      },
    });
    expect(
      await runHook(hook, preToolInput('yes-chef workflows && rm -rf ~')),
    ).toEqual({});
    expect(
      await runHook(
        hook,
        preToolInput('yes-chef workflows', { agent_id: 'sub-1' }),
      ),
    ).toEqual({});
  });

  it('keeps declared command unchanged in node task', async () => {
    const t = setup();
    t.start();

    expect(
      await runHook(
        preToolHookOf(t.options),
        preToolInput('yes-chef workflows'),
      ),
    ).toEqual({});
  });

  it('keeps subagent command unchanged', async () => {
    const t = setup();
    t.start();

    const output = await runHook(
      preToolHookOf(t.options),
      preToolInput('yes-chef ask', { agent_id: 'sub-1' }),
    );

    expect(output).toEqual({});
  });
});

describe('handles stop hook', () => {
  it('passes the reason returned by onStop to the caller and prevents the stop', async () => {
    const t = setup();
    t.start();
    t.answerStops('Declare with yes-chef done or yes-chef ask.');

    const output = await runHook(stopHookOf(t.options), stopInput());

    expect(t.stops).toHaveLength(1);
    expect(output).toEqual({
      decision: 'block',
      reason: 'Declare with yes-chef done or yes-chef ask.',
    });
  });

  it('allows stop if onStop returns null', async () => {
    const t = setup();
    t.start();

    const output = await runHook(stopHookOf(t.options), stopInput());

    expect(t.stops).toHaveLength(1);
    expect(output).toEqual({});
  });

  it('calls onStop again when retrying after blocking', async () => {
    const t = setup();
    t.start();

    await runHook(stopHookOf(t.options), stopInput({ stop_hook_active: true }));

    expect(t.stops).toHaveLength(1);
  });

  it('does not call onStop when subagent stops', async () => {
    const t = setup();
    t.start();
    const hook = stopHookOf(t.options);

    const subagentStop = await runHook(
      hook,
      stopInput({
        hook_event_name: 'SubagentStop',
        agent_id: 'a-1',
        agent_type: 'general-purpose',
        agent_transcript_path: '/x.jsonl',
      }),
    );
    const insideSubagent = await runHook(hook, stopInput({ agent_id: 'a-1' }));

    expect(t.options.hooks).not.toHaveProperty('SubagentStop');
    expect(subagentStop).toEqual({});
    expect(insideSubagent).toEqual({});
    expect(t.stops).toEqual([]);
  });
});

describe('AgentRun', () => {
  async function acknowledgeFirstMessage(t: ReturnType<typeof setup>) {
    await tick();
    t.output.push(
      sdk({
        type: 'assistant',
        parent_tool_use_id: null,
        user_message_uuids: [t.received[0]!.uuid],
        message: { content: [] },
      }),
    );
    await tick();
  }

  it('serializes early inputs when results have no message IDs', async () => {
    const t = setup();
    const run = t.start();
    const result = sdk({ type: 'result', subtype: 'success', is_error: false });
    run.send('Initial');
    run.send('First');
    run.send('Second');
    await tick();
    expect(t.received).toHaveLength(1);
    for (const next of ['First', 'Second']) {
      t.output.push(result);
      await tick();
      expect(t.received.at(-1)!.message.content).toBe(next);
      expect(t.events.at(-1)).toEqual({ type: 'turn-continued' });
    }
    t.output.push(result);
    await tick();
    expect(t.events.at(-1)).toEqual({ type: 'turn-end', ok: true });
  });

  it('keeps the process alive until a result covers the last queued message', async () => {
    const t = setup();
    const run = t.start();
    run.send('Initial');
    run.send('First follow-up');
    run.send('Second follow-up');
    await acknowledgeFirstMessage(t);
    const ids = t.received.map((message) => message.uuid);
    const result = { type: 'result', subtype: 'success', is_error: false };
    t.output.push(
      sdk({
        ...result,
        user_message_uuid: ids[0],
        user_message_uuids: [ids[0]],
      }),
    );
    await tick();
    expect(t.events).toEqual([{ type: 'turn-continued' }]);
    t.output.push(
      sdk({
        ...result,
        user_message_uuid: ids[1],
        user_message_uuids: ids.slice(1),
        total_cost_usd: 2,
      }),
    );
    await tick();
    expect(t.events).toEqual([
      { type: 'turn-continued' },
      { type: 'turn-end', ok: true, sessionCostUsd: 2 },
    ]);
    expect(t.received).toHaveLength(3);
  });

  it('does not wait for queued messages after a failed result', async () => {
    const t = setup();
    const run = t.start();
    run.send('Initial');
    run.send('Next');
    await tick();
    t.output.push(
      sdk({
        type: 'result',
        subtype: 'success',
        is_error: true,
        result: 'Failed',
        user_message_uuid: t.received[0]!.uuid,
      }),
    );
    await tick();
    expect(t.events).toEqual([
      { type: 'turn-end', ok: false, message: 'Failed' },
    ]);
  });

  it('appends sent text to user message in same process', async () => {
    const t = setup();
    const run = t.start();

    run.send('Start the node');
    await acknowledgeFirstMessage(t);
    run.send('second');
    await tick();

    expect(t.received.map((message) => message.message.content)).toEqual([
      'Start the node',
      'second',
    ]);
  });

  it('interrupts the SDK with a stop and does not throw if the SDK fails', async () => {
    const t = setup(
      {},
      { interrupt: () => Promise.reject(new Error('not running')) },
    );
    const run = t.start();

    expect(run.interrupt()).toBeUndefined();
    await tick();

    expect(t.state.interrupts).toBe(1);
  });

  it('close can be called multiple times and only reports a closed state once upon closing', async () => {
    const t = setup();
    const run = t.start();

    run.close();
    run.close();
    t.output.push(new Error('Claude Code process aborted by user'));
    await tick();

    expect(t.options.abortController?.signal.aborted).toBe(true);
    expect(t.state.promptEnded).toBe(true);
    expect(t.events).toEqual([{ type: 'closed', message: null }]);
  });
});

describe('compact', () => {
  /** The ID of the user message sent via the compact command */
  const compactId = (received: SDKUserMessage[]) => {
    const message = received.find((m) => m.message.content === '/compact');
    if (!message?.uuid) throw new Error('Expected /compact');
    return message.uuid;
  };

  const boundary = sdk({
    type: 'system',
    subtype: 'compact_boundary',
    compact_metadata: {
      trigger: 'manual',
      pre_tokens: 60_000,
      post_tokens: 9_000,
    },
  });

  it('returns after receiving /compact and ends, without signaling the end of compression', async () => {
    const t = setup();
    const run = t.start();
    let done = false;

    void run.compact().then(() => (done = true));
    await tick();
    const id = compactId(t.received);
    t.output.push(boundary);
    await tick();
    expect(done).toBe(false);

    t.output.push(
      sdk({
        type: 'result',
        subtype: 'success',
        is_error: false,
        user_message_uuid: id,
        user_message_uuids: [id],
      }),
    );
    await tick();

    expect(done).toBe(true);
    expect(t.events).toEqual([
      { type: 'compact', preTokens: 60_000, postTokens: 9_000 },
    ]);
  });

  it("passes through the turn end of another user's message and continues waiting for compression", async () => {
    const t = setup();
    const run = t.start();
    let done = false;

    run.send('Do the work');
    void run.compact().then(() => (done = true));
    await tick();
    const sent = t.received[0]!.uuid!;
    t.output.push(
      sdk({
        type: 'result',
        subtype: 'success',
        is_error: false,
        user_message_uuids: [sent],
      }),
    );
    await tick();

    expect(done).toBe(false);
    expect(t.events).toEqual([{ type: 'turn-end', ok: true }]);

    t.output.push(
      sdk({
        type: 'result',
        subtype: 'success',
        is_error: false,
        user_message_uuids: [compactId(t.received)],
      }),
    );
    await tick();

    expect(done).toBe(true);
    expect(t.events).toEqual([{ type: 'turn-end', ok: true }]);
  });

  it('does not include sent messages in results; Claude Code treats the first received result after compression as the compressed output', async () => {
    const t = setup();
    const run = t.start();

    const compacted = run.compact();
    t.output.push(boundary);
    t.output.push(sdk({ type: 'result', subtype: 'success', is_error: false }));
    await compacted;
    await tick();

    expect(t.events).toEqual([
      { type: 'compact', preTokens: 60_000, postTokens: 9_000 },
    ]);
  });

  it('ends immediately without waiting if the process ends before compression completes, and does not send after closing', async () => {
    const t = setup();
    const run = t.start();

    const compacted = run.compact();
    t.output.close();
    await compacted;
    run.close();
    await run.compact();
    await tick();

    expect(
      t.received.filter((m) => m.message.content === '/compact'),
    ).toHaveLength(1);
  });

  it('if called again during compression, waits for the same compression', async () => {
    const t = setup();
    const run = t.start();

    const first = run.compact();
    const second = run.compact();
    await tick();

    expect(second).toBe(first);
    expect(
      t.received.filter((m) => m.message.content === '/compact'),
    ).toHaveLength(1);
  });
});

describe('permissionModes', () => {
  it('exposes all granted permission modes to the SDK but defaults to auto', () => {
    const { adapter } = setup();

    const modes = adapter.permissionModes();

    expect(modes.map((mode) => mode.id).sort()).toEqual(
      [
        'acceptEdits',
        'auto',
        'bypassPermissions',
        'default',
        'dontAsk',
        'plan',
      ].sort(),
    );
    expect(modes.filter((mode) => mode.default)).toEqual([
      { id: 'auto', label: 'Auto', default: true },
    ]);
    for (const mode of modes) expect(mode.label).toMatch(/\S/);
  });
});

const MODELS = [
  {
    value: 'default',
    displayName: 'Default (recommended)',
    description: 'Opus 5.5',
  },
  { value: 'opus', displayName: 'Opus 5.5', description: '' },
  { value: 'claude-sonnet-5', displayName: 'Sonnet 5', description: '' },
] as ModelInfo[];

describe('models', () => {
  it('advertises only the effort levels exposed by each supported model', async () => {
    const t = setup(
      {},
      {
        supportedModels: async () => [
          {
            value: 'first',
            displayName: 'First',
            description: '',
            supportsEffort: true,
            supportedEffortLevels: ['low', 'high', 'max'],
          },
          {
            value: 'second',
            displayName: 'Second',
            description: '',
            supportsEffort: false,
            supportedEffortLevels: ['low'],
          },
          { value: 'older', displayName: 'Older', description: '' },
        ],
      },
    );
    expect(await t.adapter.models()).toEqual([
      { id: 'first', label: 'First', efforts: ['low', 'high', 'max'] },
      { id: 'second', label: 'Second' },
      { id: 'older', label: 'Older' },
    ]);
  });

  it('returns only models that can be selected directly', async () => {
    const t = setup({}, { supportedModels: async () => MODELS });

    const models = await t.adapter.models();

    expect(models).toEqual([
      { id: 'opus', label: 'Opus 5.5' },
      { id: 'claude-sonnet-5', label: 'Sonnet 5' },
    ]);
  });

  it('asks without starting a turn and then ends the process', async () => {
    const t = setup({}, { supportedModels: async () => MODELS });

    await t.adapter.models();
    await tick();

    expect(t.options).toMatchObject({
      pathToClaudeCodeExecutable: join(t.bin, CLAUDE),
      settingSources: ['user'],
      strictMcpConfig: true,
      persistSession: false,
    });
    expect(t.received).toEqual([]);
    expect(t.state.promptEnded).toBe(true);
    expect(t.options.abortController?.signal.aborted).toBe(true);
  });

  it('combines only concurrent queries and refreshes on retry', async () => {
    const t = setup({}, { supportedModels: async () => MODELS });

    await Promise.all([t.adapter.models(), t.adapter.models()]);
    await t.adapter.models();

    expect(t.calls).toHaveLength(2);
  });

  it('requires login even if model list is available when Claude auth is missing', async () => {
    const t = setup(
      {},
      {
        supportedModels: async () => MODELS,
        account: {
          apiProvider: 'firstParty',
          tokenSource: 'none',
          apiKeySource: 'none',
        },
      },
    );
    await expect(t.adapter.models()).rejects.toMatchObject({
      status: 'login-required',
      message: `Sign in to Claude Code. (executable: ${join(t.bin, CLAUDE)}, tokenSource: none, apiKeySource: none, CLAUDE_CONFIG_DIR: not set)`,
    });
    expect(t.received).toEqual([]);
  });

  it('accepts a Claude subscription login without a cached account profile', async () => {
    const t = setup(
      {},
      {
        supportedModels: async () => MODELS,
        account: {
          apiProvider: 'firstParty',
          subscriptionType: 'Claude Enterprise',
        },
      },
    );
    expect(await t.adapter.models()).toHaveLength(2);
  });

  it('does not prompt for Claude login with external providers', async () => {
    const t = setup(
      {},
      {
        supportedModels: async () => MODELS,
        account: { apiProvider: 'bedrock' },
      },
    );
    expect(await t.adapter.models()).toHaveLength(2);
  });

  it('rejects due to reason when list is not asked and retries later', async () => {
    let fail = true;
    const t = setup(
      {},
      {
        supportedModels: async () => {
          if (fail) throw new Error('initialize failed');
          return MODELS;
        },
      },
    );

    await expect(t.adapter.models()).rejects.toThrow('initialize failed');
    fail = false;
    expect(await t.adapter.models()).toHaveLength(2);
    expect(t.calls).toHaveLength(2);
  });

  it('rejects without Claude and for that reason', async () => {
    const t = setup({ PATH: mkdtempSync(join(tmpdir(), 'yes-chef-empty-')) });

    await expect(t.adapter.models()).rejects.toThrow(
      'Could not find the claude executable',
    );
    expect(t.calls).toEqual([]);
  });

  it('rejects due to reason when Claude Code does not respond within 30 seconds', async () => {
    vi.useFakeTimers();
    const t = setup({}, { supportedModels: () => new Promise(() => {}) });

    const models = t.adapter.models();
    const rejected = expect(models).rejects.toThrow(
      'Claude Code did not return a model list.',
    );
    await vi.advanceTimersByTimeAsync(30_000);

    await rejected;
    expect(t.options.abortController?.signal.aborted).toBe(true);
  });
});

describe('account usage', () => {
  it('reads only plan windows, without saving a session, scanning transcripts or sending a message', async () => {
    const usage = vi.fn(async () => ({
      rate_limits_available: true,
      subscription_type: 'team',
      rate_limits: {
        five_hour: { utilization: 0, resets_at: null },
        seven_day: { utilization: 87, resets_at: '2026-12-26T15:00:00+09:00' },
        seven_day_opus: { utilization: 32 },
        model_scoped: [
          { display_name: 'Fable', utilization: 50 },
          { display_name: 'Hidden', utilization: null },
        ],
      },
      session: { total_cost_usd: 12 },
    }));
    const t = setup({}, { usage });
    const report = await t.adapter.usage!(new AbortController().signal);
    expect(report).toEqual({
      plan: 'team',
      windows: [
        { minutes: 300, usedPercent: 0, resetsAt: null },
        {
          minutes: 10_080,
          usedPercent: 87,
          resetsAt: '2026-12-26T06:00:00.000Z',
        },
        { minutes: 10_080, usedPercent: 32, resetsAt: null, model: 'Opus' },
        { minutes: 10_080, usedPercent: 50, resetsAt: null, model: 'Fable' },
      ],
    });
    expect(usage).toHaveBeenCalledWith({ skipBehaviors: true });
    expect(t.options).toMatchObject({
      persistSession: false,
      strictMcpConfig: true,
      settings: { disableAllHooks: true },
    });
    expect(t.received).toEqual([]);
    expect(t.options.abortController?.signal.aborted).toBe(true);
  });

  it('does not fabricate zeroes for unsupported accounts or missing limits', async () => {
    const usage = vi
      .fn()
      .mockResolvedValueOnce({
        rate_limits_available: false,
        rate_limits: null,
      })
      .mockResolvedValueOnce({
        rate_limits_available: true,
        rate_limits: {
          five_hour: { utilization: null },
          seven_day: { utilization: 100, resets_at: 'bad' },
        },
      });
    const { adapter } = setup({}, { usage });
    const { signal } = new AbortController();
    expect(await adapter.usage!(signal)).toBeNull();
    expect(await adapter.usage!(signal)).toEqual({
      windows: [{ minutes: 10_080, usedPercent: 100, resetsAt: null }],
    });
  });

  it('closes a pending usage query on shutdown', async () => {
    const t = setup({}, { usage: () => new Promise(() => {}) });
    const controller = new AbortController();
    const pending = t.adapter.usage!(controller.signal);
    await tick();
    controller.abort();
    await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
    expect(t.options.abortController?.signal.aborted).toBe(true);
  });
});
