import { EventEmitter } from 'node:events';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';
import { setImmediate } from 'node:timers/promises';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Fields } from '../../json.js';
import type {
  AgentEvent,
  Approval,
  Handlers,
  StartOptions,
} from '../adapter.js';
import { createCodexAdapter } from './adapter.js';

const spawn = vi.hoisted(() => vi.fn());
vi.mock('node:child_process', async (original) => ({
  ...(await original<typeof import('node:child_process')>()),
  spawn,
}));

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'yes-chef-codex-'));
  const name = process.platform === 'win32' ? 'codex.exe' : 'codex';
  writeFileSync(join(dir, name), '', { mode: 0o755 });
});
afterEach(() => {
  vi.useRealTimers();
  spawn.mockReset();
  rmSync(dir, { recursive: true, force: true });
});

// Only replaces the app-server's standard input and output; CLI tools inspect arguments and stdin as actual Node
// processes.
function setup() {
  const stdin = new PassThrough();
  const stdout = new PassThrough();
  const child = Object.assign(new EventEmitter(), {
    stdin,
    stdout,
    kill: vi.fn(),
    exitCode: null,
    signalCode: null,
  });
  spawn.mockReturnValue(child);
  stdin.on('finish', () => child.emit('exit', 0));
  const messages: Fields[] = [];
  stdin.on('data', (data: Buffer) =>
    messages.push(JSON.parse(data.toString())),
  );
  const deliver = (...data: Fields[]) =>
    stdout.write(data.map((value) => JSON.stringify(value) + '\n').join(''));
  function respond(method: string, result: Fields = {}) {
    const last = messages.at(-1);
    expect(last?.method).toBe(method);
    deliver({ id: last?.id, result });
  }
  const cliEntry = join(dir, 'cli.mjs');
  writeFileSync(
    cliEntry,
    `
    import {readFileSync} from 'node:fs';
    console.log(JSON.stringify([process.argv.slice(2), readFileSync(0,'utf8'), process.env.YES_CHEF_RUN_ID]));
  `,
  );
  const adapter = createCodexAdapter({ cliEntry }, { Path: dir });
  const events: AgentEvent[] = [];
  const onQuestion = vi.fn<Handlers['onQuestion']>().mockResolvedValue(null);
  const onApproval = vi
    .fn<(request: Approval) => Promise<boolean>>()
    .mockResolvedValue(false);
  const start = (patch: Partial<StartOptions> = {}) =>
    adapter.start(
      {
        model: 'chosen',
        cwd: dir,
        systemPrompt: 'rules',
        env: { YES_CHEF_RUN_ID: 'run1' },
        ...patch,
      },
      {
        onQuestion,
        onApproval,
        onEvent: (e) => events.push(e),
        onStop: () => {
          throw new Error('no stop hook');
        },
      },
    );
  const session = {
    thread: { id: 't' },
    model: 'chosen',
    sandbox: { type: 'dangerFullAccess' },
    approvalPolicy: 'never',
    approvalsReviewer: 'user',
  };
  async function open(patch: Partial<StartOptions> = {}, reply: Fields = {}) {
    const run = start(patch);
    respond('initialize');
    await setImmediate();
    respond(patch.resumeSessionId ? 'thread/resume' : 'thread/start', {
      ...session,
      ...reply,
    });
    await setImmediate();
    return run;
  }
  async function turn(patch: Partial<StartOptions> = {}) {
    const run = await open(patch);
    run.send('hello');
    await setImmediate();
    respond('turn/start', { turn: { id: 'one' } });
    await setImmediate();
    return run;
  }
  const notify = (method: string, body: Fields = {}, id?: number | string) =>
    deliver({ method, id, params: { threadId: 't', turnId: 'one', ...body } });
  return {
    adapter,
    start,
    open,
    turn,
    notify,
    respond,
    deliver,
    child,
    events,
    messages,
    onApproval,
    onQuestion,
  };
}

describe('retrieves Codex list', () => {
  it('does not start if executable file is missing or model and permissions are incorrect', async () => {
    const { start } = setup();
    await expect(
      createCodexAdapter({ cliEntry: 'cli' }, { PATH: '' }).models(),
    ).rejects.toMatchObject({ status: 'not-installed' });
    expect(() => start({ env: { PATH: '' } })).toThrow(/codex executable/);
    for (const model of ['', ' ', 'default'])
      expect(() => start({ model })).toThrow(/model/);
    expect(() => start({ permissionMode: 'auto' })).toThrow(/permission/);
    expect(spawn).not.toHaveBeenCalled();
  });

  it('separately checks login status and does not expose account info or hidden/default models', async () => {
    const { adapter, respond, messages, child } = setup();
    const list = adapter.models();
    expect(adapter.models()).toBe(list);
    respond('initialize');
    await setImmediate();
    respond('account/read', {
      account: { type: 'chatgpt', email: 'user@example.org' },
      requiresOpenaiAuth: true,
    });
    await setImmediate();
    respond('model/list', {
      data: [
        {
          id: 'id',
          model: 'small',
          displayName: 'Small',
          isDefault: true,
          defaultReasoningEffort: 'low',
          supportedReasoningEfforts: [
            { reasoningEffort: 'low' },
            { reasoningEffort: 'persistent' },
            { reasoningEffort: 'low' },
            { reasoningEffort: ' ' },
            { reasoningEffort: 'default' },
            null,
          ],
        },
        { model: 'hidden', hidden: true },
        { model: 'default' },
      ],
      nextCursor: 'next',
    });
    await setImmediate();
    expect(messages.at(-1)?.params).toMatchObject({ cursor: 'next' });
    respond('model/list', { data: [{ model: 'large' }] });
    expect(await list).toEqual([
      { id: 'small', label: 'Small', efforts: ['low', 'persistent'] },
      { id: 'large', label: 'large' },
    ]);
    expect(messages.map((x) => x.method)).toEqual([
      'initialize',
      'initialized',
      'account/read',
      'model/list',
      'model/list',
    ]);
    expect(child.stdin.writableEnded).toBe(true);
  });

  it('terminates before listing if login is required', async () => {
    const t = setup();
    const list = t.adapter.models();
    t.respond('initialize');
    await setImmediate();
    t.respond('account/read', { account: null, requiresOpenaiAuth: true });
    await expect(list).rejects.toMatchObject({ status: 'login-required' });
    expect(t.child.stdin.writableEnded).toBe(true);
  });

  it('external provider can return empty model list without account', async () => {
    const t = setup();
    const list = t.adapter.models();
    t.respond('initialize');
    await setImmediate();
    t.respond('account/read', { account: null, requiresOpenaiAuth: false });
    await setImmediate();
    t.respond('model/list', { data: [] });
    await expect(list).resolves.toEqual([]);
  });

  it('cleans up process if no response', async () => {
    vi.useFakeTimers();
    const t = setup();
    const check = expect(t.adapter.models()).rejects.toThrow(/initialize/);
    await vi.advanceTimersByTimeAsync(30_000);
    await check;
    expect(t.child.stdin.writableEnded).toBe(true);
  });
});

describe('Codex account usage', () => {
  async function usage(account = { type: 'chatgpt' }) {
    const t = setup();
    const controller = new AbortController();
    const pending = t.adapter.usage!(controller.signal);
    t.respond('initialize');
    await setImmediate();
    t.respond('account/read', { account, requiresOpenaiAuth: true });
    await setImmediate();
    return { ...t, controller, pending };
  }

  it('reads a weekly-only primary window from the Codex bucket without starting a thread', async () => {
    const t = await usage();
    t.respond('account/rateLimits/read', {
      rateLimitsByLimitId: {
        codex: {
          planType: 'self_serve_business_prolite',
          primary: {
            usedPercent: 12,
            windowDurationMins: 10_080,
            resetsAt: 1_798_424_079,
          },
          secondary: null,
        },
        other: { primary: { usedPercent: 99 } },
      },
      rateLimits: { primary: { usedPercent: 65 } },
      accountId: 'private',
    });
    expect(await t.pending).toEqual({
      plan: 'self_serve_business_prolite',
      windows: [
        {
          minutes: 10_080,
          usedPercent: 12,
          resetsAt: '2026-12-28T02:14:39.000Z',
        },
      ],
    });
    expect(t.messages.map(({ method }) => method)).toEqual([
      'initialize',
      'initialized',
      'account/read',
      'account/rateLimits/read',
    ]);
    expect(t.child.stdin.writableEnded).toBe(true);
  });

  it('supports single-bucket responses and preserves unknown durations', async () => {
    const t = await usage();
    t.respond('account/rateLimits/read', {
      rateLimits: {
        primary: { usedPercent: 0, windowDurationMins: 300, resetsAt: null },
        secondary: { usedPercent: 55, windowDurationMins: null },
      },
    });
    expect(await t.pending).toEqual({
      windows: [
        { minutes: 300, usedPercent: 0, resetsAt: null },
        { minutes: null, usedPercent: 55, resetsAt: null },
      ],
    });
  });

  it('skips subscription requests for API key accounts', async () => {
    const t = await usage({ type: 'apiKey' });
    expect(await t.pending).toBeNull();
    expect(t.messages.at(-1)?.method).toBe('account/read');
    expect(t.child.stdin.writableEnded).toBe(true);
  });

  it('closes the server if the engine stops during a read', async () => {
    const t = await usage();
    t.controller.abort();
    await expect(t.pending).rejects.toThrow(/closed/);
    expect(t.child.stdin.writableEnded).toBe(true);
  });
});

describe('runs Codex', () => {
  it('starts a follow-up on the same thread if completion beats the queued send', async () => {
    const t = setup();
    const run = await t.turn();
    run.send('One more change');
    t.notify('turn/completed', { turn: { id: 'one', status: 'completed' } });
    await setImmediate();
    expect(t.events.slice(1)).toEqual([{ type: 'turn-continued' }]);
    expect(t.messages.at(-1)).toMatchObject({
      method: 'turn/start',
      params: { threadId: 't', input: [{ text: 'One more change' }] },
    });
    t.respond('turn/start', { turn: { id: 'two' } });
    await setImmediate();
    t.notify('turn/completed', { turn: { id: 'two', status: 'completed' } });
    expect(t.events.at(-1)).toEqual({ type: 'turn-end', ok: true });
    run.close();
  });

  it.each(['accepted', 'rejected first', 'completed first'])(
    'settles a steer racing with completion exactly once (%s)',
    async (order) => {
      const t = setup();
      const run = await t.turn();
      run.send('More');
      await setImmediate();
      const steer = t.messages.at(-1)!;
      expect(steer.method).toBe('turn/steer');
      const complete = () =>
        t.notify('turn/completed', {
          turn: { id: 'one', status: 'completed' },
        });
      if (order !== 'rejected first') complete();
      if (order === 'accepted') t.respond('turn/steer', { turnId: 'one' });
      else
        t.deliver({
          id: steer.id,
          error: { code: -32600, message: 'no active turn to steer' },
        });
      await setImmediate();
      if (order === 'rejected first') {
        expect(t.events).toHaveLength(1);
        expect(t.messages.at(-1)).toBe(steer);
        complete();
        await setImmediate();
      }
      if (order !== 'accepted') {
        expect(t.messages.at(-1)).toMatchObject({
          method: 'turn/start',
          params: { threadId: 't', input: [{ text: 'More' }] },
        });
        t.respond('turn/start', { turn: { id: 'two' } });
        await setImmediate();
        t.notify('turn/completed', {
          turn: { id: 'two', status: 'completed' },
        });
      }
      expect(t.events.filter((e) => e.type === 'turn-end')).toEqual([
        { type: 'turn-end', ok: true },
      ]);
      expect(t.messages.filter((m) => m.method === 'turn/start')).toHaveLength(
        order === 'accepted' ? 1 : 2,
      );
      run.close();
    },
  );

  it.each([
    { code: -32600, message: 'invalid input' },
    { code: -32603, message: 'no active turn to steer' },
  ])(
    'does not replay a steer after an unrelated error ($code)',
    async (error) => {
      const t = setup();
      const run = await t.turn();
      run.send('More');
      await setImmediate();
      t.notify('turn/completed', { turn: { id: 'one', status: 'completed' } });
      t.deliver({ id: t.messages.at(-1)!.id, error });
      await setImmediate();
      expect(t.events.at(-1)).toEqual({
        type: 'turn-end',
        ok: false,
        message: error.message,
      });
      expect(t.messages.at(-1)?.method).toBe('turn/steer');
    },
  );

  it.each(['response', 'completion'])(
    'fails without replay if the steer %s never arrives',
    async (missing) => {
      const t = setup();
      const run = await t.turn();
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
      run.send('More');
      await setImmediate();
      if (missing === 'response')
        t.notify('turn/completed', {
          turn: { id: 'one', status: 'completed' },
        });
      else
        t.deliver({
          id: t.messages.at(-1)!.id,
          error: { code: -32600, message: 'no active turn to steer' },
        });
      await setImmediate();
      expect(t.events).toHaveLength(1);
      await vi.advanceTimersByTimeAsync(30_000);
      expect(t.events.at(-1)).toMatchObject({ type: 'turn-end', ok: false });
      expect(t.messages.at(-1)?.method).toBe('turn/steer');
    },
  );

  it.each([false, true])(
    'applies the shared chat and node default to start and resume (resume %s)',
    async (resume) => {
      const t = setup();
      expect(t.adapter.nodeDefaultPermission).toBe('danger-full-access');
      expect(t.adapter.permissionModes().find((m) => m.default)?.id).toBe(
        'danger-full-access',
      );
      const run = await t.open(
        {
          resumeSessionId: resume ? 't' : undefined,
        },
        { sandbox: { type: 'dangerFullAccess' }, approvalPolicy: 'never' },
      );
      expect(t.messages.at(-1)).toMatchObject({
        method: resume ? 'thread/resume' : 'thread/start',
        params: { sandbox: 'danger-full-access', approvalPolicy: 'never' },
      });
      expect(t.events).toEqual([{ type: 'session', sessionId: 't' }]);
      run.close();
    },
  );

  it('stops if session opens with a bypass mode different from requested approval policy', async () => {
    const t = setup();
    await t.open(
      { permissionMode: 'danger-full-access' },
      { approvalPolicy: 'on-request' },
    );
    expect(t.events).toMatchObject([{ type: 'turn-end', ok: false }]);
  });

  it('returns selected and directly entered answers matching the Codex question ID and does not respond on retraction', async () => {
    const t = setup();
    const run = await t.turn();
    const questions = [
      {
        id: 'a',
        header: 'model',
        question: 'Choose',
        options: [{ label: 'A', description: 'Choose A' }],
      },
      {
        id: 'b',
        header: 'Other',
        question: 'input',
        options: null,
        isSecret: true,
      },
    ];
    t.onQuestion.mockResolvedValueOnce([['A'], ['custom']]);
    t.notify('item/tool/requestUserInput', { questions }, 76);
    await setImmediate();
    expect(t.onApproval).not.toHaveBeenCalled();
    expect(t.onQuestion.mock.calls[0]?.[0].questions).toMatchObject([
      { allowCustom: false },
      { allowCustom: true, isSecret: true },
    ]);
    expect(t.messages.at(-1)).toEqual({
      id: 76,
      result: {
        answers: { a: { answers: ['A'] }, b: { answers: ['custom'] } },
      },
    });
    const wait = Promise.withResolvers<string[][] | null>();
    t.onQuestion.mockReturnValueOnce(wait.promise);
    t.notify('item/tool/requestUserInput', { questions }, 77);
    t.notify('serverRequest/resolved', { requestId: 77 });
    expect(t.onQuestion.mock.calls[1]?.[0].signal.aborted).toBe(true);
    wait.resolve(null);
    await setImmediate();
    expect(t.messages.at(-1)?.id).toBe(76);
    run.close();
  });
  it('fixes task folder, model, instructions, and permissions and only advances turns after send', async () => {
    const t = setup();
    const run = await t.open(
      { permissionMode: 'workspace-write' },
      { sandbox: { type: 'workspaceWrite' }, approvalPolicy: 'on-request' },
    );
    expect(spawn).toHaveBeenCalledWith(
      expect.any(String),
      ['app-server'],
      expect.objectContaining({
        cwd: dir,
        env: { Path: dir, YES_CHEF_RUN_ID: 'run1' },
      }),
    );
    expect(t.messages.at(-1)).toMatchObject({
      method: 'thread/start',
      params: {
        cwd: dir,
        model: 'chosen',
        developerInstructions: 'rules',
        approvalPolicy: 'on-request',
        sandbox: 'workspace-write',
        dynamicTools: [{ name: 'yes_chef' }],
      },
    });
    expect(t.events).toEqual([{ type: 'session', sessionId: 't' }]);
    run.send('one');
    run.send('two');
    await setImmediate();
    t.respond('turn/start', { turn: { id: 'a' } });
    await setImmediate();
    expect(t.messages.at(-1)).toMatchObject({
      method: 'turn/steer',
      params: { expectedTurnId: 'a', input: [{ text: 'two' }] },
    });
    t.respond('turn/steer');
    run.interrupt();
    expect(t.messages.at(-1)).toMatchObject({
      method: 'turn/interrupt',
      params: { threadId: 't', turnId: 'a' },
    });
    run.close();
    run.close();
    expect(t.child.stdin.writableEnded).toBe(true);
  });

  it('does not respond to compression turn before session reuse completes', async () => {
    const t = setup();
    const run = await t.open(
      { resumeSessionId: 't', permissionMode: 'read-only' },
      { sandbox: { type: 'readOnly' }, approvalPolicy: 'on-request' },
    );
    expect(t.messages.at(-1)).toMatchObject({
      method: 'thread/resume',
      params: { threadId: 't', model: 'chosen', sandbox: 'read-only' },
    });
    const done = run.compact();
    run.send('go');
    await setImmediate();
    t.respond('thread/compact/start');
    t.notify('turn/started', { turn: { id: 'compress' } });
    await setImmediate();
    expect(t.messages.at(-1)?.method).toBe('thread/compact/start');
    t.notify('turn/completed', {
      turn: { id: 'compress', status: 'completed' },
    });
    await done;
    await setImmediate();
    expect(t.events).toHaveLength(1);
    expect(t.messages.at(-1)?.method).toBe('turn/start');
    run.close();
  });

  it.each([
    { model: 'different' },
    { thread: { id: 'other' } },
    { sandbox: { type: 'workspaceWrite' } },
    { approvalsReviewer: 'auto_review' },
  ])(
    'stops if session opens differently from specified before transmission %j',
    async (reply) => {
      const t = setup();
      const run = await t.open({ resumeSessionId: 't' }, reply);
      run.send('hello');
      await setImmediate();
      expect(t.events).toEqual([
        { type: 'turn-end', ok: false, message: expect.any(String) },
      ]);
      expect(t.messages.at(-1)?.method).toBe('thread/resume');
      expect(t.child.stdin.writableEnded).toBe(true);
    },
  );

  it('distinguishes the main thread total from context usage and ignores child threads and stale turns', async () => {
    const t = setup();
    const run = await t.turn();
    const usage = {
      total: { totalTokens: 42_100 },
      last: { totalTokens: 3_500 },
    };
    t.notify('thread/tokenUsage/updated', {
      threadId: 'child',
      tokenUsage: usage,
    });
    t.notify('thread/tokenUsage/updated', { tokenUsage: usage });
    t.notify('thread/tokenUsage/updated', {
      turnId: 'previous',
      tokenUsage: { total: { totalTokens: 100 } },
    });
    t.notify('thread/tokenUsage/updated', {
      tokenUsage: { total: { totalTokens: 43_000 } },
    });
    expect(t.events).toMatchObject([
      { type: 'session' },
      { type: 'session-tokens', total: 42_100 },
      { type: 'context', usedTokens: 3_500 },
      { type: 'session-tokens', total: 43_000 },
    ]);
    run.close();
  });

  it('receives only body, tools, and tokens from the main session and treats declared re-requests as new turns', async () => {
    const t = setup();
    const run = await t.open();
    run.send('go');
    await setImmediate();
    const item = { type: 'agentMessage', text: 'reply' };
    t.deliver(
      { id: t.messages.at(-1)?.id, result: { turn: { id: 'one' } } },
      {
        method: 'turn/started',
        params: { threadId: 't', turn: { id: 'one' } },
      },
      { method: 'item/completed', params: { threadId: 'child', item } },
      {
        method: 'item/started',
        params: {
          threadId: 't',
          item: { type: 'commandExecution', command: 'ls' },
        },
      },
      {
        method: 'item/agentMessage/delta',
        params: { threadId: 't', delta: 'reply' },
      },
      { method: 'item/completed', params: { threadId: 't', item } },
      {
        method: 'thread/tokenUsage/updated',
        params: {
          threadId: 't',
          tokenUsage: { last: { totalTokens: 12 }, modelContextWindow: 123 },
        },
      },
      {
        method: 'turn/completed',
        params: { threadId: 't', turn: { id: 'one', status: 'completed' } },
      },
    );
    expect(t.events).toMatchObject([
      { type: 'session' },
      { type: 'tool', input: { command: 'ls' } },
      { type: 'text', text: 'reply' },
      { type: 'context', usedTokens: 12, windowTokens: 123 },
      { type: 'turn-end', ok: true },
    ]);
    run.send('remind');
    await setImmediate();
    expect(t.messages.at(-1)?.method).toBe('turn/start');
    run.close();
  });

  it('each model switch, turn error, and process abnormal termination is reported as failure only once', async () => {
    for (const failure of ['reroute', 'turn', 'exit']) {
      const t = setup();
      await t.turn();
      if (failure === 'reroute')
        t.notify('model/rerouted', { toModel: 'other' });
      if (failure === 'turn')
        t.notify('turn/completed', {
          turn: { id: 'one', status: 'failed', error: { message: 'no quota' } },
        });
      t.child.emit('close', 1);
      expect(t.events).toMatchObject([
        { type: 'session' },
        {
          type: 'turn-end',
          ok: false,
          message: expect.stringMatching(/other|no quota|exited/),
        },
      ]);
    }
  });

  it.each([undefined, 'high'])(
    'sends only explicit effort on fresh and resumed turns (%s)',
    async (effort) => {
      for (const resumeSessionId of [undefined, 't']) {
        const t = setup();
        const run = await t.turn({ effort, resumeSessionId });
        const turn = t.messages.find((m) => m.method === 'turn/start')!;
        if (effort) expect(turn.params).toMatchObject({ effort });
        else expect(turn.params).not.toHaveProperty('effort');
        run.send('follow up');
        await setImmediate();
        expect(t.messages.at(-1)?.method).toBe('turn/steer');
        expect(t.messages.at(-1)?.params).not.toHaveProperty('effort');
        t.respond('turn/steer');
        run.close();
      }
    },
  );

  const toolRequest = {
    mode: 'form',
    serverName: 'tracker',
    message: 'Run search?',
    requestedSchema: { type: 'object', properties: {} },
    _meta: {
      codex_approval_kind: 'mcp_tool_call',
      tool_name: 'search',
      tool_params: { project: 'demo' },
      persist: ['session', 'always'],
    },
  };

  it.each([true, false])(
    'asks for one MCP call without persisting the choice (allow %s)',
    async (allow) => {
      const t = setup();
      const run = await t.turn();
      t.onApproval.mockResolvedValueOnce(allow);
      t.notify('mcpServer/elicitation/request', toolRequest, 600);
      await setImmediate();
      expect(t.onApproval).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({
          tool: 'tracker.search',
          input: { message: 'Run search?', arguments: { project: 'demo' } },
        }),
      );
      expect(t.messages.at(-1)).toEqual({
        id: 600,
        result: {
          action: allow ? 'accept' : 'decline',
          content: allow ? {} : null,
          _meta: null,
        },
      });
      run.close();
    },
  );

  it('does not turn URL, data entry or unrelated MCP forms into tool grants', async () => {
    const t = setup();
    const run = await t.turn();
    const invalid = [
      { mode: 'url', url: 'https://example.org' },
      { mode: 'openai/userVerification' },
      { _meta: null },
      { _meta: { ...toolRequest._meta, codex_approval_kind: 'browser_auth' } },
      { _meta: { ...toolRequest._meta, codex_requires_user_input: true } },
      {
        requestedSchema: {
          type: 'object',
          properties: { email: { type: 'string' } },
        },
      },
    ];
    for (const [id, patch] of invalid.entries()) {
      t.notify(
        'mcpServer/elicitation/request',
        { ...toolRequest, ...patch },
        id,
      );
      await setImmediate();
      expect(t.messages.at(-1)).toEqual({
        id,
        result: { action: 'decline', content: null, _meta: null },
      });
    }
    expect(t.onApproval).not.toHaveBeenCalled();
    expect(t.onQuestion).not.toHaveBeenCalled();
    run.close();
  });

  it('withdraws an MCP approval when Codex cancels it', async () => {
    const t = setup();
    const run = await t.turn();
    const pending = Promise.withResolvers<boolean>();
    t.onApproval.mockReturnValueOnce(pending.promise);
    t.notify('mcpServer/elicitation/request', toolRequest, 'approval');
    t.notify('serverRequest/resolved', { requestId: 'approval' });
    expect(t.onApproval.mock.calls[0]?.[0].signal.aborted).toBe(true);
    pending.resolve(true);
    await setImmediate();
    expect(t.messages.some((m) => m.id === 'approval')).toBe(false);
    run.close();
  });

  it('approves only once and cancels pending approvals on retraction and termination', async () => {
    const t = setup();
    const run = await t.turn();
    t.onApproval.mockResolvedValueOnce(true);
    t.notify(
      'item/commandExecution/requestApproval',
      { command: 'test' },
      'external',
    );
    await setImmediate();
    expect(t.messages.at(-1)).toEqual({
      id: 'external',
      result: { decision: 'accept' },
    });
    t.notify('item/fileChange/requestApproval', {}, 101);
    await setImmediate();
    expect(t.messages.at(-1)).toEqual({
      id: 101,
      result: { decision: 'decline' },
    });
    t.notify(
      'item/permissions/requestApproval',
      { permissions: { network: { enabled: true } } },
      102,
    );
    await setImmediate();
    expect(t.messages.at(-1)).toMatchObject({
      id: 102,
      result: { permissions: {}, scope: 'turn' },
    });
    const waiting = Promise.withResolvers<boolean>();
    t.onApproval.mockReturnValue(waiting.promise);
    t.notify('item/commandExecution/requestApproval', {}, 103);
    t.notify('item/fileChange/requestApproval', {}, 104);
    t.notify('serverRequest/resolved', { requestId: 103 });
    const signals = t.onApproval.mock.calls.slice(-2).map(([a]) => a.signal);
    expect(signals.map((s) => s.aborted)).toEqual([true, false]);
    run.close();
    expect(signals[1]?.aborted).toBe(true);
    waiting.resolve(true);
    await setImmediate();
    expect(t.messages.at(-1)?.id).toBe(102);
  });

  it('runs standalone declaration only with CLI call and allows no shell input, other threads, or arbitrary commands', async () => {
    const t = setup();
    const run = await t.turn();
    const call = {
      tool: 'yes_chef',
      arguments: { args: ['done'], stdin: '$(echo test)\nResult' },
    };
    t.notify('item/tool/call', { ...call, threadId: 'child' }, 40);
    t.notify(
      'item/tool/call',
      { ...call, arguments: { args: ['done', '--help'], stdin: '' } },
      41,
    );
    t.notify(
      'item/tool/call',
      { ...call, arguments: { args: ['workflow', 'save'], stdin: '' } },
      42,
    );
    t.notify('item/tool/call', call, 43);
    await vi.waitFor(() => expect(t.messages.at(-1)?.id).toBe(43));
    expect(t.messages.slice(-4)).toMatchObject([
      { id: 40, error: { code: -32601 } },
      { id: 41, result: { success: false } },
      { id: 42, result: { success: false } },
      {
        id: 43,
        result: {
          success: true,
          contentItems: [
            {
              text:
                JSON.stringify([['done'], call.arguments.stdin, 'run1']) + '\n',
            },
          ],
        },
      },
    ]);
    expect(t.onApproval).not.toHaveBeenCalled();
    run.close();
  });

  function checkCommand(t: ReturnType<typeof setup>) {
    return async (command: string, success: boolean) => {
      const args = command.split(' ');
      t.notify(
        'item/tool/call',
        { tool: 'yes_chef', arguments: { args, stdin: '' } },
        command,
      );
      await vi.waitFor(
        () =>
          expect(t.messages.at(-1)).toMatchObject({
            id: command,
            result: {
              success,
              ...(success && {
                contentItems: [
                  { text: JSON.stringify([args, '', 'run1']) + '\n' },
                ],
              }),
            },
          }),
        { timeout: 3000 },
      );
    };
  }

  it('limits list collection to help and submission', async () => {
    const t = setup();
    const run = await t.turn({
      env: { YES_CHEF_RUN_ID: 'run1', YES_CHEF_RUN_KIND: 'list' },
    });
    const call = checkCommand(t);
    for (const command of ['help', 'help done', 'done'])
      await call(command, true);
    for (const command of [
      'ask',
      'context',
      'help context',
      'task',
      'task --result plan',
      'task --round 1',
    ])
      await call(command, false);
    expect(t.onApproval).not.toHaveBeenCalled();
    run.close();
  });

  it('allows node discovery, requests approval for history and rejects unsupported arguments', async () => {
    const t = setup();
    const run = await t.turn();
    const call = checkCommand(t);
    for (const command of [
      'help',
      'help ask',
      'context',
      'context --map',
      'context --output',
      'task --round 1',
    ])
      await call(command, true);
    for (const command of [
      'help workflow',
      'help context extra',
      'context --map --output',
      'context other',
      'task other',
      'task --result ../id',
      'task --result n other',
      'task --round 0',
      'task --round -1',
      'task --round 1 other',
      'task --round 1/other',
    ])
      await call(command, false);
    expect(t.onApproval).not.toHaveBeenCalled();
    await call('task', false);
    await call('task --result plan', false);
    expect(t.onApproval.mock.calls.map(([a]) => [a.tool, a.input])).toEqual([
      ['yes-chef task', {}],
      ['yes-chef task', { args: ['task', '--result', 'plan'] }],
    ]);
    t.onApproval.mockResolvedValueOnce(true);
    await call('task --result plan', true);
    run.close();
  });

  it('passes all arguments and standard input directly to CLI', async () => {
    const t = setup();
    const run = await t.turn({ allowCli: true });
    const args = ['workflow', 'save', 'demo'];
    t.notify(
      'item/tool/call',
      { tool: 'yes_chef', arguments: { args, stdin: '{}' } },
      'save',
    );
    await vi.waitFor(() =>
      expect(t.messages.at(-1)).toMatchObject({
        id: 'save',
        result: {
          success: true,
          contentItems: [{ text: JSON.stringify([args, '{}', 'run1']) + '\n' }],
        },
      }),
    );
    run.close();
  });
});
