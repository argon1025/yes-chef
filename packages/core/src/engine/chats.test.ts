import { problems } from './problems.js';
import { prompts } from '../prompts/index.js';
import { readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { AgentUnavailableError } from '../agents/adapter.js';
import { API_URL_ENV, CHAT_ID_ENV, RUN_ID_ENV } from '../agents/node-cli.js';
import type { ChatEvent } from '../records.js';
import { FakeAdapter, type FakeRun } from '../test-support/fake-adapter.js';
import {
  createTestEngine,
  kinds,
  type TestEngine,
  type TestEngineOptions,
} from '../test-support/test-engine.js';
import { agentNode, workflow } from '../test-support/workflows.js';
import { chatTitle } from './chats.js';

let t: TestEngine;
afterEach(async () => {
  await t.cleanup();
});

async function open(options: TestEngineOptions = {}): Promise<TestEngine> {
  t = await createTestEngine({
    workflows: {
      review: workflow([agentNode('n1')], { name: 'PR review' }),
      deploy: workflow([agentNode('n1')], { name: 'Deploy' }),
    },
    ...options,
  });
  return t;
}

/** Creates a conversation with the first message and returns the launched process. */
async function start(text = 'Create a review workflow'): Promise<FakeRun> {
  await t.engine.createChat({ agent: 'claude', model: 'sonnet', text });
  await t.engine.idle();
  return t.adapter.last;
}

/** Notifies the session and ends the turn. */
async function finish(run: FakeRun, sessionCostUsd?: number): Promise<void> {
  run.turnEnd(sessionCostUsd);
  await t.engine.idle();
}

/** Retrieves only records from the first conversation. */
async function eventsOf<K extends ChatEvent['kind']>(
  kind: K,
): Promise<Extract<ChatEvent, { kind: K }>[]> {
  return (await t.chatEvents('chat_1')).filter(
    (event): event is Extract<ChatEvent, { kind: K }> => event.kind === kind,
  );
}

describe('workflow improvement review', () => {
  it.each([true, false])(
    'uses one review policy with or without an attached workflow (attached: %s)',
    async (attached) => {
      await open();
      const chat = await t.engine.createChat({
        agent: 'claude',
        model: 'sonnet',
        text: attached ? 'Review the selected workflow' : 'Improve PR review',
        workflows: attached ? ['review'] : [],
      });
      const run = t.adapter.last;
      expect(run.options.systemPrompt).toBe(prompts.chatSystem);
      expect(t.engine.chatRestriction(chat.id)).toBeUndefined();
      await t.engine.reviewWorkflow('review', { chat: chat.id });
      expect(t.engine.chatRestriction(chat.id)).toBe('review');
      expect(t.engine.chatRestriction('another')).toBeUndefined();
      expect(t.engine.listTasks()).toHaveLength(0);
      run.session('same');
      await finish(run);
      await t.engine.sendChatMessage(chat.id, {
        text: 'Use my approved version',
      });
      expect(t.adapter.last.options.resumeSessionId).toBe('same');
      expect(t.engine.chatRestriction(chat.id)).toBeUndefined();
    },
  );
});

describe('creates conversation', () => {
  it('creates conversation with first message, opens workflow assistant in conversation workspace, and sends message', async () => {
    await open();
    const chat = await t.engine.createChat({
      agent: 'claude',
      model: 'sonnet',
      text: 'Create a review workflow\nHere are the details',
    });
    await t.engine.idle();

    expect(chat).toMatchObject({
      id: 'chat_1',
      title: 'Create a review workflow',
      agent: 'claude',
      model: 'sonnet',
      status: 'running',
    });
    const run = t.adapter.last;
    expect(run.sent).toEqual([
      'Create a review workflow\nHere are the details',
    ]);
    expect(run.options).toMatchObject({
      cwd: join(t.paths.chats, 'chat_1', 'workspace'),
      systemPrompt: expect.stringContaining(prompts.chatSystem),
      model: 'sonnet',
      denyMessage: prompts.toolDenied,
      allowCli: true,
    });
    expect(run.options.resumeSessionId).toBeUndefined();
    expect(run.options.permissionMode).toBeUndefined();
    expect(run.chatId).toBe('chat_1');
    expect(run.options.env[API_URL_ENV]).toBe('http://127.0.0.1:4720');
    // Since the node run ID is missing, `yes-chef done` and `ask` are rejected.
    expect(run.options.env).not.toHaveProperty(RUN_ID_ENV);
    expect(run.options.env[CHAT_ID_ENV]).toBe('chat_1');

    expect(await t.chatEvents('chat_1')).toEqual([
      expect.objectContaining({
        seq: 1,
        kind: 'user',
        text: 'Create a review workflow\nHere are the details',
      }),
    ]);
    // chat.json omits the ID because the folder name provides it.
    const stored = JSON.parse(
      await readFile(join(t.paths.chats, 'chat_1', 'chat.json'), 'utf8'),
    ) as Record<string, unknown>;
    expect(stored).not.toHaveProperty('id');
    expect(stored).toMatchObject({ status: 'running', agent: 'claude' });
  });

  it('opens with selected model and permission mode and saves to chat.json', async () => {
    await open();
    await t.engine.createChat({
      agent: 'claude',
      model: 'model-b',
      permission: 'plan',
      text: 'Hello',
    });
    await t.engine.idle();

    expect(t.adapter.last.options).toMatchObject({
      model: 'model-b',
      permissionMode: 'plan',
    });
    expect(t.chat('chat_1')).toMatchObject({
      model: 'model-b',
      permission: 'plan',
    });
  });

  it.each([
    ['Empty model', { agent: 'claude', model: ' ', text: 'Create' }],
    ['Automatic model', { agent: 'claude', model: 'default', text: 'Create' }],
    ['Unknown agent', { agent: 'nope', model: 'sonnet', text: 'Hello' }],
    ['Empty message', { agent: 'claude', model: 'sonnet', text: ' \n ' }],
    [
      'Missing target workflow',
      { agent: 'claude', model: 'sonnet', text: 'Hello', workflows: ['gone'] },
    ],
  ])(
    'if %s, returns INVALID and does not create conversation',
    async (_name, request) => {
      await open();
      await expect(t.engine.createChat(request)).rejects.toMatchObject({
        code: 'INVALID',
      });
      expect(t.engine.listChats()).toEqual([]);
      expect(t.adapter.runs).toEqual([]);
    },
  );

  it('uses the first nonempty line and applies the task title length limit', () => {
    expect(chatTitle('\n\n  First   line  \nSecond line')).toBe('First line');
    expect(chatTitle('가'.repeat(200))).toHaveLength(120);
  });

  it('does not enforce concurrent execution limits', async () => {
    await open({ config: { maxConcurrentAgents: 1 } });
    await t.engine.createChat({
      agent: 'claude',
      model: 'sonnet',
      text: 'One',
    });
    await t.engine.createChat({
      agent: 'claude',
      model: 'sonnet',
      text: 'Two',
    });
    await t.engine.idle();

    expect(t.adapter.runs).toHaveLength(2);
    expect(t.engine.listChats().map((chat) => chat.status)).toEqual([
      'running',
      'running',
    ]);
  });
});

describe('assistant instructions and replies', () => {
  it('keeps the assistant prompt independent of model discovery and provider errors', async () => {
    await open();
    t.adapter.modelList = [{ id: 'fast-one', label: 'Private label' }];
    await t.engine.listAgents();
    const run = await start();
    expect(run.options.systemPrompt).toBe(prompts.chatSystem);
    expect(run.options.systemPrompt).not.toMatch(/fast-one|Private label/);
    await finish(run);
    t.adapter.modelList = new Error('Private error from the provider');
    await t.engine.listAgents();
    await t.engine.sendChatMessage('chat_1', { text: 'Refresh' });
    expect(t.adapter.last.options.systemPrompt).not.toMatch(
      /fast-one|Private error/,
    );
  });

  it('preserves Markdown and uses the same instructions on resume', async () => {
    await open();
    const run = await start();
    run.session('s1');
    const text = '```mermaid\nflowchart LR\n A --> B\n```';
    run.text(text);
    await finish(run);
    await t.engine.sendChatMessage('chat_1', { text: 'Continue' });
    expect(t.adapter.last.options.systemPrompt).toBe(prompts.chatSystem);
    expect(await eventsOf('text')).toMatchObject([{ text }]);
  });

  it('delivers a choice only once across windows', async () => {
    await open();
    const run = await start();
    run.session('s1');
    run.text('Which option?\n1. Accept\n2. Reject');
    await finish(run);
    const replyTo = (await eventsOf('text'))[0]!.seq;
    const request = {
      text: 'Accept',
      replyTo,
    };
    const results = await Promise.allSettled([
      t.engine.sendChatMessage('chat_1', request),
      t.engine.sendChatMessage('chat_1', request),
    ]);
    expect(results[0]?.status).toBe('fulfilled');
    expect(results[1]).toMatchObject({
      status: 'rejected',
      reason: { code: 'CONFLICT' },
    });
    expect(t.adapter.last.sent).toEqual([request.text]);
    expect(t.adapter.last.options.resumeSessionId).toBe('s1');
    expect((await eventsOf('user')).at(-1)).toMatchObject({
      text: request.text,
    });
  });

  it('keeps the question active across background tools until another message arrives', async () => {
    await open();
    const run = await start();
    run.text('Select an output format?\n- Table\n- List');
    run.emit({
      type: 'tool',
      name: 'yes_chef',
      input: { args: ['help'] },
      startsSubagent: false,
    });
    const replyTo = (await eventsOf('text'))[0]!.seq;
    await t.engine.sendChatMessage('chat_1', { text: 'List', replyTo });
    expect(run.sent.at(-1)).toBe('List');
    run.text('Which list?\n- A\n- B');
    await expect(
      t.engine.sendChatMessage('chat_1', { text: 'Table', replyTo }),
    ).rejects.toMatchObject({ code: 'CONFLICT' });
  });

  it('prevents a stale reply after an interrupt', async () => {
    await open();
    const run = await start();
    run.text('Which option?\n1. Accept\n2. Reject');
    const replyTo = (await eventsOf('text'))[0]!.seq;
    const send = () =>
      t.engine.sendChatMessage('chat_1', { text: 'Pick', replyTo });
    await t.engine.interruptChat('chat_1');
    await expect(send()).rejects.toMatchObject({ code: 'CONFLICT' });
    expect(await eventsOf('user')).toHaveLength(1);
  });
});

describe('handles turn and continuation', () => {
  it('records agent events with session and closes process upon turn end, then returns to idle', async () => {
    await open();
    const run = await start();
    run.session('s1');
    run.text('I will create a workflow.');
    run.emit({
      type: 'tool',
      name: 'Bash',
      input: { command: 'yes-chef plugins' },
      startsSubagent: false,
    });
    await finish(run);

    expect(run.closed).toBe(true);
    expect(t.chat('chat_1')).toMatchObject({ status: 'idle', sessionId: 's1' });
    const events = await t.chatEvents('chat_1');
    expect(kinds(events)).toEqual(['user', 'text', 'tool', 'turn-end']);
    expect(events[1]).toMatchObject({
      session: 's1',
      text: 'I will create a workflow.',
    });
    expect(events[3]).toMatchObject({ ok: true });
    expect(events[3]).not.toHaveProperty('run');
    expect(events[3]).not.toHaveProperty('node');
  });

  it('always halts when requested', async () => {
    await open();
    const run = await start();
    expect(run.tryStop()).toBeNull();
    await t.engine.idle();
    expect(t.chat('chat_1').status).toBe('idle');
  });

  it('keeps session open in new process', async () => {
    await open();
    const first = await start();
    first.session('s1');
    await finish(first);

    const chat = await t.engine.sendChatMessage('chat_1', {
      text: 'Thank you',
    });
    await t.engine.idle();

    expect(chat.status).toBe('running');
    expect(t.adapter.runs).toHaveLength(2);
    expect(t.adapter.last.options.resumeSessionId).toBe('s1');
    expect(t.adapter.last.sent).toEqual(['Thank you']);
  });

  it('sends message directly to running process', async () => {
    await open();
    const run = await start();
    run.session('s1');

    await t.engine.sendChatMessage('chat_1', { text: 'Do this too' });
    await t.engine.idle();

    expect(t.adapter.runs).toHaveLength(1);
    expect(run.sent).toEqual(['Create a review workflow', 'Do this too']);
    const users = await eventsOf('user');
    expect(users[1]).toMatchObject({ text: 'Do this too', session: 's1' });
  });

  it('keeps effort on follow-ups, applies changes on the next process and can clear the override', async () => {
    await open();
    t.adapter.modelList = [
      { id: 'sonnet', label: 'Sonnet', efforts: ['low', 'high'] },
    ];
    const chat = await t.engine.createChat({
      agent: 'claude',
      model: 'sonnet',
      effort: 'high',
      permission: 'plan',
      text: 'First',
    });
    const first = t.adapter.last;
    first.session('s1');
    expect(first.options.effort).toBe('high');
    await t.engine.sendChatMessage(chat.id, {
      text: 'Still running',
      effort: 'low',
    });
    expect(first.options.effort).toBe('high');
    expect(t.chat(chat.id)).toMatchObject({
      effort: 'low',
      permission: 'plan',
    });
    await finish(first);
    await t.engine.sendChatMessage(chat.id, { text: 'Resume' });
    expect(t.adapter.last.options).toMatchObject({
      resumeSessionId: 's1',
      effort: 'low',
      permissionMode: 'plan',
    });
    await finish(t.adapter.last);
    await t.engine.sendChatMessage(chat.id, { text: 'Reset', effort: '' });
    await t.engine.idle();
    expect(t.adapter.last.options).not.toHaveProperty('effort');
    expect(t.chat(chat.id)).not.toHaveProperty('effort');
    expect(t.chat(chat.id).permission).toBe('plan');
  });

  it('rejects unsupported effort without starting a chat or changing an existing one', async () => {
    await open();
    t.adapter.modelList = [{ id: 'sonnet', label: 'Sonnet', efforts: ['low'] }];
    const request = {
      agent: 'claude',
      model: 'sonnet',
      text: 'Hello',
      effort: 'max',
    };
    await expect(t.engine.createChat(request)).rejects.toMatchObject({
      diagnostic: { code: 'unsupported-effort' },
    });
    await expect(
      t.engine.createChat({ ...request, model: 'missing' }),
    ).rejects.toMatchObject({ diagnostic: { code: 'unknown-model' } });
    expect(t.engine.listChats()).toEqual([]);
    const run = await start();
    await finish(run);
    await expect(
      t.engine.sendChatMessage(run.chatId, { text: 'More', effort: 'max' }),
    ).rejects.toMatchObject({ diagnostic: { code: 'unsupported-effort' } });
    expect(t.chat(run.chatId)).not.toHaveProperty('effort');
    expect(t.adapter.runs).toHaveLength(1);
  });

  it('uses fixed model and only changes permission mode then saves and loads from next process', async () => {
    await open();
    const run = await start();

    await expect(
      t.engine.setChatPermission('chat_1', 'plan'),
    ).rejects.toMatchObject({ code: 'CONFLICT' });
    await expect(
      t.engine.sendChatMessage('chat_1', {
        text: 'Continue',
        permission: 'plan',
      }),
    ).rejects.toMatchObject({ code: 'CONFLICT' });
    expect(t.chat('chat_1').permission).toBeUndefined();
    await finish(run);
    await t.engine.setChatPermission('chat_1', 'plan');
    await t.engine.idle();
    expect(
      JSON.parse(
        await readFile(join(t.paths.chats, 'chat_1', 'chat.json'), 'utf8'),
      ),
    ).toMatchObject({
      model: 'sonnet',
      status: 'idle',
      permission: 'plan',
    });
    expect(t.adapter.last).toBe(run);

    await t.engine.sendChatMessage('chat_1', { text: 'Next' });
    await t.engine.idle();
    expect(t.adapter.last.options).toMatchObject({
      model: 'sonnet',
      permissionMode: 'plan',
    });

    // If empty, defaults to the default value.
    await finish(t.adapter.last);
    await t.engine.sendChatMessage('chat_1', {
      text: 'Again',
      permission: '',
    });
    await t.engine.idle();
    expect(t.chat('chat_1')).toHaveProperty('model', 'sonnet');
    expect(t.chat('chat_1')).not.toHaveProperty('permission');
    expect(t.adapter.last.options.model).toBe('sonnet');
  });

  it('missing conversation returns NOT_FOUND, empty message returns INVALID', async () => {
    await open();
    await start();
    await expect(
      t.engine.sendChatMessage('chat_9', { text: 'Hello' }),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await expect(
      t.engine.sendChatMessage('chat_1', { text: '' }),
    ).rejects.toMatchObject({ code: 'INVALID' });
  });
});

describe('target workflow', () => {
  it('agent appends workflow ID and name to user text, record keeps text and workflow separate', async () => {
    await open();
    await t.engine.createChat({
      agent: 'claude',
      model: 'sonnet',
      text: 'Combine these two',
      workflows: ['review', 'deploy', 'review'],
    });
    await t.engine.idle();

    const targets = [
      { id: 'review', name: 'PR review' },
      { id: 'deploy', name: 'Deploy' },
    ];
    expect(t.adapter.last.sent).toEqual([
      'Combine these two\n\nSelected workflows:\n- PR review (ID: review)\n- Deploy (ID: deploy)',
    ]);
    expect(await eventsOf('user')).toEqual([
      expect.objectContaining({
        text: 'Combine these two',
        workflows: targets,
      }),
    ]);
    // The target is not saved in chat.json.
    expect(JSON.stringify(t.chat('chat_1'))).not.toContain('review');
  });

  it('prior message confirms target workflow while later message does not override', async () => {
    await open();
    const run = await start('Initial');
    await Promise.all([
      t.engine.sendChatMessage('chat_1', {
        text: 'One',
        workflows: ['deploy'],
      }),
      t.engine.sendChatMessage('chat_1', { text: 'Two' }),
    ]);
    await t.engine.idle();
    expect(run.sent.map((m) => m.split('\n')[0])).toEqual([
      'Initial',
      'One',
      'Two',
    ]);
    expect((await eventsOf('user')).map((e) => e.text)).toEqual([
      'Initial',
      'One',
      'Two',
    ]);
  });

  it('appends to response message, rejects on missing workflow', async () => {
    await open();
    const run = await start();

    await t.engine.sendChatMessage('chat_1', {
      text: 'This too',
      workflows: ['deploy'],
    });
    await expect(
      t.engine.sendChatMessage('chat_1', {
        text: 'That too',
        workflows: ['x'],
      }),
    ).rejects.toMatchObject({ code: 'INVALID' });
    await t.engine.idle();

    expect(run.sent.at(-1)).toBe(
      'This too\n\nSelected workflows:\n- Deploy (ID: deploy)',
    );
    expect((await eventsOf('user')).map((event) => event.text)).toEqual([
      'Create a review workflow',
      'This too',
    ]);
  });
});

describe('estimated cost from the session total', () => {
  it('adds turn cost to conversation by differencing current session cumulative cost from prior cumulative value', async () => {
    await open();
    const first = await start();
    first.session('s1');
    await finish(first, 0.2);
    await t.engine.sendChatMessage('chat_1', { text: 'Continue' });
    await t.engine.idle();
    const second = t.adapter.last;
    second.session('s1');
    await finish(second, 0.5);

    expect(t.chat('chat_1').costUsd).toBe(0.5);
    expect((await eventsOf('turn-end')).map((event) => event.costUsd)).toEqual([
      0.2, 0.3,
    ]);
  });

  it("stops and retains previous session's cost when opening a new session", async () => {
    await open();
    const first = await start();
    first.session('s1');
    await finish(first, 0.4);
    await t.engine.sendChatMessage('chat_1', { text: 'Continue' });
    await t.engine.idle();
    const second = t.adapter.last;
    second.session('s2');
    await finish(second, 0.1);

    expect(t.chat('chat_1')).toMatchObject({
      status: 'idle',
      costUsd: 0.4,
      sessionId: 's1',
      sessionCostUsd: 0.4,
    });
  });
});

describe('tool usage approval', () => {
  it('distinguishes query from general approval, validates per-query responses, and does not record secret answers', async () => {
    const adapter = new FakeAdapter({
      nodeDefaultPermission: 'bypassPermissions',
    });
    await open({ adapters: [adapter] });
    const run = await start();
    expect(run.options.permissionMode).toBeUndefined();
    const questions = [
      {
        header: 'model',
        question: 'Choose',
        options: [{ label: 'opus', description: 'model' }],
        allowCustom: false,
      },
      {
        header: 'secret',
        question: 'input',
        options: [],
        allowCustom: true,
        isSecret: true,
      },
    ];
    const reply = run.handlers.onQuestion({
      id: 'q',
      tool: 'requestUserInput',
      questions,
      signal: new AbortController().signal,
    });
    const normal = run.requestApproval('b', 'Bash');
    await t.engine.idle();
    expect(t.chat('chat_1').approval).toMatchObject({ id: 'q', questions });
    expect(t.osNotices.at(-1)?.kind).toBe('question');
    for (const bad of [
      true,
      [['opus']],
      [['opus', 'more'], ['ok']],
      [['other'], ['ok']],
      [['opus'], [' ']],
    ]) {
      await expect(
        t.engine.answerChatApproval('chat_1', 'q', bad),
      ).rejects.toMatchObject({ code: 'INVALID' });
    }
    const answers = [['opus'], ['private']];
    await t.engine.answerChatApproval('chat_1', 'q', answers);
    expect(await reply).toEqual(answers);
    expect(t.chat('chat_1').approval?.id).toBe('b');
    await expect(
      t.engine.answerChatApproval('chat_1', 'q', answers),
    ).rejects.toMatchObject({ code: 'CONFLICT' });
    await expect(
      t.engine.answerChatApproval('chat_1', 'b', answers),
    ).rejects.toMatchObject({ code: 'INVALID' });
    await t.engine.answerChatApproval('chat_1', 'b', true);
    expect(await normal.answer).toBe(true);
    await t.engine.idle();
    expect(await eventsOf('approval-answer')).toMatchObject([
      { id: 'q', answers: [['opus'], []] },
      { id: 'b', allow: true },
    ]);
  });

  it('does not allow revoked or skipped queries', async () => {
    await open();
    const run = await start();
    const controller = new AbortController();
    const request = {
      tool: 'AskUserQuestion',
      questions: [
        { header: 'Answer', question: 'input', options: [], allowCustom: true },
      ],
    };
    const first = run.handlers.onQuestion({
      ...request,
      id: 'q1',
      signal: controller.signal,
    });
    const second = run.handlers.onQuestion({
      ...request,
      id: 'q2',
      signal: new AbortController().signal,
    });
    await t.engine.idle();
    controller.abort();
    await t.engine.idle();
    expect(await first).toBeNull();
    expect(t.chat('chat_1').approval?.id).toBe('q2');
    await t.engine.answerChatApproval('chat_1', 'q2', false);
    expect(await second).toBeNull();
    expect(t.chat('chat_1').status).toBe('running');
  });
  it('displays and notifies approval request, continues after user responds', async () => {
    await open();
    const run = await start();
    run.session('s1');
    const request = run.requestApproval('a1', 'Bash', { command: 'rm x' });
    await t.engine.idle();

    expect(t.chat('chat_1')).toMatchObject({
      status: 'approval',
      approval: { id: 'a1', tool: 'Bash', input: { command: 'rm x' } },
    });
    expect(t.osNotices.at(-1)).toEqual({
      kind: 'approval',
      chat: 'Create a review workflow',
      tool: 'Bash',

      chatId: 'chat_1',
    });

    await expect(
      t.engine.answerChatApproval('chat_1', 'other', true),
    ).rejects.toMatchObject({ code: 'CONFLICT' });
    const chat = await t.engine.answerChatApproval('chat_1', 'a1', true);

    expect(await request.answer).toBe(true);
    expect(chat.status).toBe('running');
    expect(chat).not.toHaveProperty('approval');
    await t.engine.idle();
    expect(kinds(await t.chatEvents('chat_1'))).toEqual([
      'user',
      'approval-request',
      'approval-answer',
    ]);
  });

  it('displays approval requests one at a time when multiple are present', async () => {
    await open();
    const run = await start();
    const first = run.requestApproval('a1', 'Bash');
    const second = run.requestApproval('a2', 'Write');
    await t.engine.idle();
    expect(t.chat('chat_1').approval?.id).toBe('a1');

    await t.engine.answerChatApproval('chat_1', 'a1', false);
    await t.engine.idle();

    expect(await first.answer).toBe(false);
    expect(t.chat('chat_1')).toMatchObject({
      status: 'approval',
      approval: { id: 'a2' },
    });
    await t.engine.answerChatApproval('chat_1', 'a2', true);
    expect(await second.answer).toBe(true);
    expect(t.chat('chat_1').status).toBe('running');
  });

  it('returns to responding state when agent withdraws request', async () => {
    await open();
    const run = await start();
    const request = run.requestApproval('a1', 'Bash');
    await t.engine.idle();
    request.withdraw();
    await t.engine.idle();

    expect(await request.answer).toBe(false);
    expect(t.chat('chat_1').status).toBe('running');
    expect(t.chat('chat_1')).not.toHaveProperty('approval');
  });
});

describe('interruption', () => {
  it('halts responding turn, closes process, puts in idle state, and continues next message in same session', async () => {
    await open();
    const run = await start();
    run.session('s1');
    const request = run.requestApproval('a1', 'Bash');
    await t.engine.idle();

    const chat = await t.engine.interruptChat('chat_1');
    await t.engine.idle();

    expect(chat.status).toBe('idle');
    expect(chat).not.toHaveProperty('approval');
    expect(run.interrupts).toBe(1);
    expect(run.closed).toBe(true);
    expect(await request.answer).toBe(false);
    // Turns ending after closure are discarded.
    run.turnEnd(1);
    await t.engine.idle();
    expect(kinds(await t.chatEvents('chat_1'))).toEqual([
      'user',
      'approval-request',
      'human',
    ]);

    await t.engine.sendChatMessage('chat_1', { text: 'Retry' });
    await t.engine.idle();
    expect(t.adapter.last.options.resumeSessionId).toBe('s1');
  });

  it('does not allow stopping an idle conversation', async () => {
    await open();
    await finish(await start());
    await expect(t.engine.interruptChat('chat_1')).rejects.toMatchObject({
      code: 'CONFLICT',
    });
  });
});

describe('reports error', () => {
  it('keeps conversation in pending state and retains reason upon turn failure', async () => {
    await open();
    const run = await start();
    run.turnFailed('Usage limit');
    await t.engine.idle();

    expect(t.chat('chat_1').status).toBe('idle');
    const error = problems.turnFailed('Usage limit');
    expect(await eventsOf('turn-end')).toEqual([
      expect.objectContaining({ ok: false, error }),
    ]);
    expect(t.osNotices.at(-1)).toMatchObject({
      kind: 'error',
      chatId: 'chat_1',
    });
  });

  it('keeps conversation in pending state and retains reason when process fails to complete turn', async () => {
    await open();
    const run = await start();
    run.exit('signal 9');
    await t.engine.idle();

    expect(t.chat('chat_1').status).toBe('idle');
    expect(await eventsOf('error')).toEqual([
      expect.objectContaining({
        error: problems.chatClosed('signal 9'),
      }),
    ]);
  });

  it('keeps conversation in pending state and retains reason when agent cannot be executed, then awaits next message', async () => {
    await open();
    t.adapter.startError = new AgentUnavailableError('claude is missing');
    const chat = await t.engine.createChat({
      agent: 'claude',
      model: 'sonnet',
      text: 'Hello',
    });
    await t.engine.idle();

    expect(chat.status).toBe('idle');
    expect(await eventsOf('error')).toEqual([
      expect.objectContaining({
        error: problems.agentUnavailable('claude is missing'),
      }),
    ]);

    await t.engine.sendChatMessage('chat_1', { text: 'Retry' });
    await t.engine.idle();
    expect(t.chat('chat_1').status).toBe('running');
  });

  it('keeps conversation in pending state and retains reason when agent is no longer available', async () => {
    await open();
    await finish(await start());
    t = await t.restart({ adapters: [new FakeAdapter({ id: 'codex' })] });

    await t.engine.sendChatMessage('chat_1', { text: 'Retry' });
    await t.engine.idle();

    expect(t.chat('chat_1').status).toBe('idle');
    expect(await eventsOf('error')).toEqual([
      expect.objectContaining({
        error: problems.unknownAgent('claude'),
      }),
    ]);
  });
});

describe('triggers notification', () => {
  it('delivers conversation ID upon turn completion', async () => {
    await open();
    await finish(await start());

    const done = {
      kind: 'done',
      chat: 'Create a review workflow',

      chatId: 'chat_1',
    };
    expect(t.osNotices).toEqual([done]);
    expect(t.stream).toContainEqual({
      type: 'notification',
      notification: done,
    });
  });
});

describe('resumes conversation', () => {
  it('moves conversation from responding or approval pending to pending state and continues session in next message', async () => {
    await open();
    const run = await start();
    run.session('s1');
    run.requestApproval('a1', 'Bash');
    await t.engine.idle();
    expect(t.chat('chat_1').status).toBe('approval');

    t = await t.restart();

    expect(t.chat('chat_1')).toMatchObject({ status: 'idle', sessionId: 's1' });
    expect(t.chat('chat_1')).not.toHaveProperty('approval');
    expect(await eventsOf('error')).toEqual([
      expect.objectContaining({
        error: problems.chatInterruptedByExit(),
      }),
    ]);
    await t.engine.sendChatMessage('chat_1', { text: 'Resume' });
    await t.engine.idle();
    expect(t.adapter.last.options.resumeSessionId).toBe('s1');
  });

  it('shuts down the workflow assistant process when the workflow engine is stopped', async () => {
    await open();
    const run = await start();
    await t.engine.stop();
    expect(run.closed).toBe(true);
  });
});

describe('retrieves and deletes', () => {
  it('keeps the list ordered by most recent changes', async () => {
    await open();
    await finish(await start('One'));
    t.clock.advance(1_000);
    await t.engine.createChat({
      agent: 'claude',
      model: 'sonnet',
      text: 'Two',
    });
    await t.engine.idle();
    t.clock.advance(1_000);
    await t.engine.sendChatMessage('chat_1', { text: 'One more' });
    await t.engine.idle();

    expect(t.engine.listChats().map((chat) => chat.id)).toEqual([
      'chat_1',
      'chat_2',
    ]);
    expect(t.engine.getChat('chat_2').title).toBe('Two');
    await expect(
      Promise.resolve().then(() => t.engine.getChat('chat_9')),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  it('returns only records after the after cursor', async () => {
    await open();
    await finish(await start());
    expect(
      (await t.engine.getChatEvents('chat_1', 1)).map((event) => event.kind),
    ).toEqual(['turn-end']);
  });

  it('prevents deletion while a conversation is responding or awaiting approval', async () => {
    await open();
    const run = await start();
    await expect(t.engine.deleteChat('chat_1')).rejects.toMatchObject({
      code: 'CONFLICT',
    });
    run.requestApproval('a1', 'Bash');
    await t.engine.idle();
    await expect(t.engine.deleteChat('chat_1')).rejects.toMatchObject({
      code: 'CONFLICT',
    });
  });

  it('deletes the idle chat folder and emits an event while preserving workflows created in the chat', async () => {
    await open();
    await start();
    await t.engine.createWorkflow(
      'made',
      workflow([agentNode('n1')], { name: 'Created' }),
      { chat: 'chat_1' },
    );
    await finish(t.adapter.last);

    await t.engine.deleteChat('chat_1');

    await expect(stat(join(t.paths.chats, 'chat_1'))).rejects.toThrow();
    expect(t.engine.listChats()).toEqual([]);
    expect(t.stream).toContainEqual({ type: 'chat-deleted', chatId: 'chat_1' });
    await expect(t.engine.getWorkflow('made')).resolves.toMatchObject({
      id: 'made',
    });
  });
});

describe('keeps workflow saved from assistant conversation', () => {
  it("keeps record in the conversation's history and displays it on screen when conversation ID or edit is provided", async () => {
    await open();
    await start();
    const definition = workflow([agentNode('n1')], { name: 'New review' });

    const created = await t.engine.createWorkflow(undefined, definition, {
      chat: 'chat_1',
    });
    await t.engine.updateWorkflow('review', definition, { chat: 'chat_1' });
    await t.engine.createWorkflow('plain', definition);
    await t.engine.idle();

    expect(await eventsOf('workflow-saved')).toEqual([
      expect.objectContaining({
        workflow: created.id,
        name: 'New review',
        created: true,
      }),
      expect.objectContaining({
        workflow: 'review',
        name: 'New review',
        created: false,
      }),
    ]);
    expect(t.stream).toContainEqual({
      type: 'chat-event',
      chatId: 'chat_1',
      event: expect.objectContaining({ kind: 'workflow-saved' }),
    });
  });

  it('continues without a chat record if the conversation does not exist', async () => {
    await open();
    await expect(
      t.engine.createWorkflow('w2', workflow([agentNode('n1')]), {
        chat: 'chat_9',
      }),
    ).resolves.toMatchObject({ id: 'w2' });
  });

  it('does not record rejected saves', async () => {
    await open();
    await start();
    await expect(
      t.engine.createWorkflow('review', workflow([agentNode('n1')]), {
        chat: 'chat_1',
      }),
    ).rejects.toMatchObject({ code: 'CONFLICT' });
    await t.engine.idle();
    expect(await eventsOf('workflow-saved')).toEqual([]);
  });
});

it('keeps withdrawn requests hidden and processes remaining requests in order', async () => {
  await open();
  const run = await start();
  const first = run.requestApproval('a', 'Read');
  const middle = run.requestApproval('b', 'Write');
  const last = run.requestApproval('c', 'Edit');
  await t.engine.idle();
  middle.withdraw();
  await t.engine.answerChatApproval('chat_1', 'a', true);
  expect(t.chat('chat_1').approval?.id).toBe('c');
  await t.engine.interruptChat('chat_1');
  expect(await Promise.all([first.answer, middle.answer, last.answer])).toEqual(
    [true, false, false],
  );
  expect((await eventsOf('approval-request')).map((event) => event.id)).toEqual(
    ['a', 'c'],
  );
});

it('returns conversation after adapter send exception', async () => {
  await open();
  t.adapter.sendError = new Error('Send failed');
  const run = await start();
  expect(run.closes).toBe(1);
  expect(t.engine.getChat(run.chatId).status).toBe('idle');
  await t.engine.sendChatMessage(run.chatId, { text: 'Retry' });
  expect(t.adapter.last.sent).toEqual(['Retry']);
});
