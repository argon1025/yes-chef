import { problems } from '../problems.js';
import { prompts } from '../../prompts/index.js';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { AgentUnavailableError } from '../../agents/adapter.js';
import { API_URL_ENV, RUN_ID_ENV } from '../../agents/node-cli.js';
import { FakeAdapter, type FakeRun } from '../../test-support/fake-adapter.js';
import { testPlugin } from '../../test-support/fakes.js';
import {
  createTestEngine,
  deferred,
  kinds,
  type TestEngine,
  type TestEngineOptions,
} from '../../test-support/test-engine.js';
import {
  agentNode,
  pluginNode,
  workflow,
} from '../../test-support/workflows.js';
import type { AgentNode, WorkflowDefinition } from '@yes-chef/workflow';
import { localMinute } from '../local-time.js';

let t: TestEngine;
afterEach(async () => {
  await t.cleanup();
});

async function open(
  definition: WorkflowDefinition,
  options: TestEngineOptions = {},
): Promise<TestEngine> {
  t = await createTestEngine({ workflows: { w: definition }, ...options });
  return t;
}

async function trigger(input = 'PR-1'): Promise<string> {
  const task = await t.engine.createTask('w', { trigger: 'manual', input });
  await t.engine.idle();
  return task.id;
}

/** Declare completion and end the turn. */
async function finishTurn(run: FakeRun, result = 'Result'): Promise<void> {
  await t.engine.declareDone(run.runId, result);
  run.tryStop();
  await t.engine.idle();
}

/** Declare completion and carry over the session's accumulated cost before ending the turn. */
async function finishTurnWithCost(
  run: FakeRun,
  sessionCostUsd: number,
): Promise<void> {
  await t.engine.declareDone(run.runId, 'Result');
  run.tryStop(sessionCostUsd);
  await t.engine.idle();
}

function single(patch: Partial<AgentNode> = {}): WorkflowDefinition {
  return workflow([agentNode('n1', { name: 'Review', ...patch })], {
    name: 'PR review',
  });
}

describe('agent and model', () => {
  it('records the selected effort per node and reuses the session across different levels', async () => {
    await open(
      workflow([
        agentNode('one', { effort: 'low' }),
        agentNode('two', {
          effort: 'high',
          session: { mode: 'continue', from: 'one' },
        }),
        agentNode('three', { session: { mode: 'continue', from: 'two' } }),
      ]),
    );
    t.adapter.modelList = [
      { id: 'sonnet', label: 'Sonnet', efforts: ['low', 'high'] },
    ];
    const id = await trigger();
    expect(t.task(id).current?.effort).toBe('low');
    expect(t.adapter.last.options.effort).toBe('low');
    t.adapter.last.session('same');
    await finishTurn(t.adapter.last);
    expect(t.adapter.last.options).toMatchObject({
      resumeSessionId: 'same',
      effort: 'high',
    });
    await finishTurn(t.adapter.last);
    expect(t.adapter.last.options.resumeSessionId).toBe('same');
    expect(t.adapter.last.options).not.toHaveProperty('effort');
    await finishTurn(t.adapter.last);
    expect(t.tasks.runs(id).map((r) => r.effort)).toEqual([
      'low',
      'high',
      undefined,
    ]);
    expect(
      (await t.events(id))
        .filter((e) => e.kind === 'node-start')
        .map((e) => e.effort),
    ).toEqual(['low', 'high', undefined]);
  });

  it('checks an explicit effort on cold start before launching a saved task', async () => {
    await open(single({ effort: 'max' }));
    t.adapter.modelList = [{ id: 'sonnet', label: 'Sonnet', efforts: ['low'] }];
    const id = await trigger();
    expect(t.task(id)).toMatchObject({
      status: 'stopped',
      error: { code: 'unsupported-effort' },
    });
    expect(t.adapter.runs).toHaveLength(0);
  });

  it('requires a fresh declaration after a follow-up, including when a prior turn finishes late', async () => {
    await open(single());
    const id = await trigger();
    const run = t.adapter.last;
    await t.engine.declareDone(run.runId, 'Original result');
    await t.engine.sendMessage(
      id,
      t.task(id).current?.run ?? 'gone',
      'Use the updated input',
    );
    expect(t.task(id).current?.declared).toBeUndefined();
    expect(run.handlers.onStop()).toBeNull();
    await t.engine.declareAsk(run.runId);
    run.emit({ type: 'turn-continued' });
    await t.engine.idle();
    expect(run.closed).toBe(false);
    expect(t.task(id).status).toBe('running');
    expect(t.task(id).current?.declared).toBeUndefined();
    run.turnEnd();
    expect(run.sent.at(-1)).toBe(prompts.stopReminder);
    await finishTurn(run, 'Revised result');
    expect(t.tasks.runs(id)).toMatchObject([{ result: 'Revised result' }]);
  });

  it.each(['read-only', 'workspace-write'])(
    'maintains %s permissions and task directory even when referencing shared path',
    async (permission) => {
      const adapter = new FakeAdapter({ id: 'codex' });
      await open(
        single({
          agent: 'codex',
          permission,
          prompt: { template: 'Shared path {{$workflow.shared}}' },
        }),
        { adapters: [adapter] },
      );
      const id = await trigger();
      expect(adapter.last.options).toMatchObject({
        permissionMode: permission,
        cwd: t.tasks.workspaceDir(id),
      });
      expect(adapter.last.sent[0]).toContain(
        path.join(t.paths.workflows, 'w', 'shared'),
      );
    },
  );

  it('fixes node default permissions in execution record and prioritizes explicitly granted permissions', async () => {
    const adapter = new FakeAdapter({
      nodeDefaultPermission: 'bypassPermissions',
    });
    await open(
      workflow([agentNode('n1'), agentNode('n2', { permission: 'plan' })]),
      { adapters: [adapter] },
    );
    expect((await t.engine.listAgents())[0]?.nodeDefaultPermission).toBe(
      'bypassPermissions',
    );
    const id = await trigger();
    expect(adapter.last.options.permissionMode).toBe('bypassPermissions');
    expect(t.task(id).current?.permission).toBe('bypassPermissions');
    adapter.last.session('s1');
    await t.engine.idle();
    await t.engine.interrupt(id);
    adapter.nodeDefaultPermission = 'auto';
    await t.engine.resume(id);
    await t.engine.idle();
    expect(adapter.last.options.permissionMode).toBe('bypassPermissions');
    await finishTurn(adapter.last);
    expect(adapter.last.options.permissionMode).toBe('plan');
  });

  it('keeps tool questions in slot and execution, waits, and delivers response on same turn', async () => {
    await open(single());
    const id = await trigger();
    const run = t.adapter.last;
    const reply = run.handlers.onQuestion({
      id: 'q',
      tool: 'requestUserInput',
      signal: new AbortController().signal,
      questions: [
        {
          header: 'format',
          question: 'What is the result?',
          options: [],
          allowCustom: true,
        },
      ],
    });
    await t.engine.idle();
    expect(t.task(id)).toMatchObject({
      reason: 'approval',
      current: { approval: { id: 'q' } },
    });
    expect(t.osNotices.at(-1)?.kind).toBe('question');
    await t.engine.answerApproval(id, 'q', [['Table']]);
    expect(await reply).toEqual([['Table']]);
    expect(t.task(id).status).toBe('running');
    expect(run.closed).toBe(false);
    expect(t.adapter.runs).toHaveLength(1);
  });
  it('launches node with few agents, models, and permission modes', async () => {
    const codex = new FakeAdapter({ id: 'codex' });
    await open(single({ agent: 'codex', model: 'gpt', permission: 'plan' }), {
      adapters: [new FakeAdapter(), codex],
    });
    await trigger();
    expect(codex.last.options).toMatchObject({
      model: 'gpt',
      permissionMode: 'plan',
    });
    expect(t.task('task_1').current).toMatchObject({
      agent: 'codex',
      model: 'gpt',
    });
  });

  it('halts with error and notifies when agent is unavailable', async () => {
    await open(single({ agent: 'nope' }));
    const id = await trigger();
    expect(t.task(id)).toMatchObject({
      status: 'stopped',
      reason: 'error',
      error: problems.unknownAgent('nope'),
    });
    expect(t.osNotices).toEqual([
      expect.objectContaining({ kind: 'error', taskId: id, workflow: 'w' }),
    ]);
  });

  it('keeps error when agent cannot be run', async () => {
    await open(single());
    t.adapter.startError = new AgentUnavailableError('claude is missing');
    const id = await trigger();
    expect(t.task(id)).toMatchObject({
      status: 'stopped',
      reason: 'error',
      error: problems.agentUnavailable('claude is missing'),
    });
  });
});

describe('starts process', () => {
  it('launches environment with node execution ID, API address, and CLI folder from workspace', async () => {
    await open(single());
    const id = await trigger();
    const { options } = t.adapter.last;
    expect(options.cwd).toBe(t.tasks.workspaceDir(id));
    expect(options.env[RUN_ID_ENV]).toBe('run_1');
    expect(options.env.YES_CHEF_RUN_KIND).toBe('task');
    expect(options.allowCli).toBeFalsy();
    expect(options.env).not.toHaveProperty('YES_CHEF_CHAT_ID');
    expect(options.env[API_URL_ENV]).toBe('http://127.0.0.1:4720');
    const pathKey = Object.keys(options.env).find(
      (key) => key.toUpperCase() === 'PATH',
    )!;
    expect(options.env[pathKey]!.split(path.delimiter)[0]).toBe(t.paths.bin);
  });

  it('includes the current node contract in the shared instructions', async () => {
    await open(single());
    await trigger();
    expect(t.adapter.last.options.systemPrompt).toBe(
      prompts.nodeSystem({ workflow: 'PR review', node: 'Review' }),
    );
  });

  it('keeps agent feedback and instructions independent of the UI language', async () => {
    await open(single());
    await trigger();
    const before = t.adapter.last.options;
    expect(before.denyMessage).toBe(prompts.toolDenied);
    await t.engine.updateConfig({ language: 'en' });
    await trigger();
    expect(t.adapter.last.options.denyMessage).toBe(before.denyMessage);
    expect(t.adapter.last.options.systemPrompt).toBe(before.systemPrompt);
  });

  it('records start message with workflow, node, input, previous result, output schema, and prompt', async () => {
    const output = { type: 'object' };
    await open(
      workflow([
        agentNode('n1', { name: 'Research' }),
        pluginNode('p1', 'test/echo', { name: 'Report' }),
        agentNode('n2', { name: 'Fix', output, prompt: 'Fix it' }),
      ]),
      {
        plugins: [
          testPlugin({
            nodes: { echo: { execute: () => ({ text: 'Plugin result' }) } },
          }),
        ],
      },
    );
    const id = await trigger('Input');
    await finishTurn(t.adapter.last, 'Research result');

    const expected = prompts.nodeStart({
      input: 'Input',
      previous: { node: 'Report', result: { text: 'Plugin result' } },
      prompt: 'Fix it',
    });
    expect(t.adapter.last.sent).toEqual([expected]);
    const prompt = (await t.events(id)).findLast(
      (event) => event.kind === 'prompt',
    );
    expect(prompt).toMatchObject({ text: expected, run: 'run_3', node: 'n2' });
  });
});

describe('manages session', () => {
  const twoAgents = (session: AgentNode['session'], patch = {}) =>
    workflow([
      agentNode('n1'),
      agentNode('n2'),
      agentNode('n3', { session, ...patch }),
    ]);

  async function runFirstTwo(): Promise<void> {
    await trigger();
    t.adapter.last.session('A');
    await finishTurn(t.adapter.last);
    t.adapter.last.session('B');
    await finishTurn(t.adapter.last);
  }

  it('continues session of selected node', async () => {
    await open(twoAgents({ mode: 'continue', from: 'n1' }));
    await runFirstTwo();
    expect(t.adapter.runs[2]!.options.resumeSessionId).toBe('A');
    expect(t.task('task_1').current).toMatchObject({
      node: 'n3',
      session: 'A',
    });
    const start = (await t.events('task_1')).findLast(
      (event) => event.kind === 'node-start',
    );
    expect(start).toMatchObject({ sessionMode: 'continue', session: 'A' });
  });

  it('halts at node if no session exists and cannot bypass via message', async () => {
    await open(twoAgents({ mode: 'continue', from: 'n1' }));
    const id = await trigger();
    await finishTurn(t.adapter.last);
    t.adapter.last.session('B');
    await finishTurn(t.adapter.last);
    expect(t.task(id)).toMatchObject({
      status: 'stopped',
      reason: 'error',
      current: { node: 'n3' },
      error: problems.sessionUnavailable('missing'),
    });
    await expect(
      t.engine.sendMessage(id, t.task(id).current?.run ?? 'gone', 'Answer'),
    ).rejects.toMatchObject({
      code: 'CONFLICT',
    });
    expect(t.adapter.runs).toHaveLength(2);
  });

  it('pins the agent and model for linked sessions when the live workflow changes', async () => {
    const flow = (model: string) =>
      workflow([
        agentNode('n1', { model }),
        agentNode('n2', { model, session: { mode: 'continue', from: 'n1' } }),
      ]);
    await open(flow('sonnet'));
    const id = await trigger();
    t.adapter.last.session('A');
    t.workflows.put('w', flow('opus'));
    await finishTurn(t.adapter.last);
    expect(t.task(id)).toMatchObject({
      status: 'running',
      current: { node: 'n2', model: 'sonnet' },
    });
    expect(t.adapter.last.options).toMatchObject({
      resumeSessionId: 'A',
      model: 'sonnet',
    });
    expect(t.adapter.runs).toHaveLength(2);
  });

  it("keeps session nodes from continuing with another agent's session", async () => {
    const codex = new FakeAdapter({ id: 'codex' });
    await open(
      workflow([
        agentNode('n1'),
        agentNode('n2', { session: { mode: 'new' } }),
        agentNode('n3', {
          agent: 'codex',
          session: { mode: 'continue', from: 'n1' },
        }),
      ]),
      { adapters: [new FakeAdapter(), codex] },
    );
    await trigger();
    t.adapter.last.session('A');
    await finishTurn(t.adapter.last);
    expect(t.adapter.last.options.resumeSessionId).toBeUndefined();
    await finishTurn(t.adapter.last);
    expect(codex.runs).toHaveLength(0);
    expect(t.task('task_1')).toMatchObject({
      status: 'stopped',
      error: problems.sessionUnavailable('agent'),
    });
  });

  it('returns shortened conversation before sending prompt when compact is enabled', async () => {
    await open(twoAgents({ mode: 'continue', from: 'n1', compact: true }));
    await runFirstTwo();
    const third = t.adapter.runs[2]!;
    expect(third.compacts).toBe(1);
    expect(third.sent).toHaveLength(1);
  });

  async function compactingTurn() {
    await open(twoAgents({ mode: 'continue', from: 'n1', compact: true }));
    const id = await trigger();
    t.adapter.last.session('A');
    await finishTurn(t.adapter.last);
    let release!: () => void;
    const compacting = new Promise<void>((resolve) => {
      release = resolve;
    });
    // Ensure the next process's compact does not finish until the test is released.
    const originalStart = t.adapter.start.bind(t.adapter);
    const started = new Promise<FakeRun>((resolve) => {
      t.adapter.start = (options, handlers) => {
        const run = originalStart(options, handlers) as FakeRun;
        run.compactResult = compacting;
        resolve(run);
        return run;
      };
    });
    await t.engine.declareDone(t.adapter.last.runId, 'x');
    t.adapter.last.tryStop();
    const third = await started;
    return { third, release, id };
  }

  it('waits for compaction to finish before sending the prompt', async () => {
    const { third, release } = await compactingTurn();
    try {
      expect(third.compacts).toBe(1);
      expect(third.sent).toEqual([]);
    } finally {
      release();
    }
    await t.engine.idle();
    expect(third.sent).toHaveLength(1);
  });

  it('places messages sent during compaction after the node start prompt', async () => {
    const { id, third, release } = await compactingTurn();
    try {
      await t.engine.sendMessage(
        id,
        t.task(id).current?.run ?? 'gone',
        'Follow-up 1',
      );
      await t.engine.sendMessage(
        id,
        t.task(id).current?.run ?? 'gone',
        'Follow-up 2',
      );
      expect(third.sent).toEqual([]);
      await expect(
        t.engine.declareDone(third.runId, 'early'),
      ).rejects.toMatchObject({ code: 'NOT_FOUND' });
    } finally {
      release();
    }
    await t.engine.idle();
    expect(third.sent).toEqual([
      expect.any(String),
      'Follow-up 1',
      'Follow-up 2',
    ]);
    expect(third.sent[0]).not.toBe('Follow-up 1');
  });
  it("exits immediately without waiting for adapter's compact completion if paused during compression", async () => {
    const { id, third, release } = await compactingTurn();
    try {
      await t.engine.interrupt(id);
      const finished = await Promise.race([
        t.engine.idle().then(() => true),
        new Promise((resolve) => setTimeout(() => resolve(false), 300)),
      ]);
      expect(finished).toBe(true);
    } finally {
      release();
    }
    await t.engine.idle();
    expect(third.sent).toEqual([]);
    expect(third.closed).toBe(true);
  });

  it('sends message unchanged when agent does not support compact', async () => {
    await open(twoAgents({ mode: 'continue', from: 'n1', compact: true }), {
      adapters: [new FakeAdapter({ supports: { compact: false } })],
    });
    await runFirstTwo();
    expect(t.adapter.runs[2]!.compacts).toBe(0);
    expect(t.adapter.runs[2]!.sent).toHaveLength(1);
  });
});

describe('enforces concurrent execution limit', () => {
  it('waits and starts in original order when session slot becomes available', async () => {
    await open(single(), { config: { maxConcurrentAgents: 1 } });
    const first = await trigger('a');
    const second = await trigger('b');
    const third = await trigger('c');
    expect(t.task(first).status).toBe('running');
    expect(t.task(second).status).toBe('queued');
    expect(t.task(third).status).toBe('queued');
    expect(t.adapter.runs).toHaveLength(1);

    await finishTurn(t.adapter.runs[0]!);
    expect(t.task(first)).toMatchObject({ status: 'finished', reason: 'done' });
    expect(t.task(second).status).toBe('running');
    expect(t.task(third).status).toBe('queued');
    expect(t.adapter.runs[1]!.options.env[RUN_ID_ENV]).toBe(
      t.task(second).current!.run,
    );
  });

  it('does not occupy a slot when node pauses after query', async () => {
    await open(single(), { config: { maxConcurrentAgents: 1 } });
    const first = await trigger('a');
    const second = await trigger('b');
    await t.engine.declareAsk(t.adapter.last.runId);
    t.adapter.last.tryStop();
    await t.engine.idle();
    expect(t.task(first)).toMatchObject({
      status: 'action-required',
      reason: 'question',
    });
    expect(t.task(second).status).toBe('running');
  });

  it('starts immediately when limit is increased in settings', async () => {
    await open(single(), { config: { maxConcurrentAgents: 1 } });
    await trigger('a');
    const second = await trigger('b');
    const third = await trigger('c');
    await t.engine.updateConfig({ maxConcurrentAgents: 3 });
    await t.engine.idle();
    expect(t.task(second).status).toBe('running');
    expect(t.task(third).status).toBe('running');
  });

  it('plugin node does not take a stand', async () => {
    const pending = deferred<never>();
    let running = 0;
    await open(workflow([pluginNode('p1', 'test/slow')]), {
      config: { maxConcurrentAgents: 1 },
      plugins: [
        testPlugin({
          nodes: {
            slow: {
              execute: () => {
                running += 1;
                return pending.promise;
              },
            },
          },
        }),
      ],
    });
    t.workflows.put('agent', single());
    await trigger('a');
    await trigger('b');
    await t.engine.createTask('agent', { trigger: 'manual', input: 'c' });
    await t.engine.idle();
    expect(running).toBe(2);
    expect(t.task('task_3').status).toBe('running');
  });
});

describe('records events', () => {
  it('stores session id and appends it to each subsequent event', async () => {
    await open(single());
    const id = await trigger();
    const run = t.adapter.last;
    run.session('S1');
    run.text('I will take a look');
    run.emit({
      type: 'tool',
      name: 'Bash',
      input: { command: 'ls' },
      startsSubagent: false,
    });
    run.emit({
      type: 'subagent',
      agent: {
        id: 'a1',
        parentId: null,
        title: 'Research',
        kind: null,
        model: null,
        status: 'running',
        tokens: null,
        toolUses: null,
        durationMs: null,
      },
    });
    run.emit({ type: 'compact', preTokens: 100, postTokens: 10 });
    run.emit({ type: 'context', usedTokens: 1, windowTokens: 2, model: null });
    await t.engine.idle();

    expect(t.task(id).current!.session).toBe('S1');
    const events = (await t.events(id)).slice(-4);
    expect(events).toMatchObject([
      { kind: 'text', text: 'I will take a look' },
      { kind: 'tool', name: 'Bash', input: { command: 'ls' } },
      { kind: 'subagent', agent: { id: 'a1' } },
      { kind: 'compact', preTokens: 100, postTokens: 10 },
    ]);
    for (const event of events) {
      expect(event).toMatchObject({ run: 'run_1', node: 'n1', session: 'S1' });
    }
  });

  it('records Markdown verbatim and ignores blank replies', async () => {
    await open(single());
    const id = await trigger();
    const text =
      '```mermaid\nflowchart LR\n A --> B\n```\n\nWhich region?\n1. North\n2. South';
    t.adapter.last.text(text);
    t.adapter.last.text('  ');
    await t.engine.idle();
    const replies = (await t.events(id)).filter(
      (event) => event.kind === 'text',
    );
    expect(replies).toMatchObject([{ text }]);
  });

  it('sends recorded events to subscribers', async () => {
    await open(single());
    const id = await trigger();
    t.adapter.last.text('Hello');
    await t.engine.idle();
    expect(t.stream).toContainEqual({
      type: 'task-event',
      taskId: id,
      event: expect.objectContaining({ kind: 'text' }),
      last: { kind: 'text', text: 'Hello', at: '2026-12-11T00:00:00.000Z' },
    });
  });
});

describe('end of turn', () => {
  it('declares completion and upon turn end records result and proceeds to next node', async () => {
    await open(workflow([agentNode('n1'), agentNode('n2')]));
    const id = await trigger();
    const run = t.adapter.last;
    run.session('S1');
    await finishTurn(run, 'First result');

    expect(run.closed).toBe(true);
    expect(t.tasks.runs(id)).toEqual([
      {
        run: 'run_1',
        node: 'n1',
        nodeName: 'n1 node',
        type: 'agent',
        status: 'done',
        result: 'First result',
        agent: 'claude',
        model: 'sonnet',
        session: 'S1',
        startedAt: '2026-12-11T00:00:00.000Z',
        endedAt: '2026-12-11T00:00:00.000Z',
      },
    ]);
    expect(t.task(id).current).toMatchObject({ node: 'n2', run: 'run_2' });
    expect(kinds(await t.events(id))).toEqual([
      'task-created',
      'node-start',
      'status',
      'prompt',
      'declared',
      'turn-end',
      'node-end',
      'node-start',
      'prompt',
    ]);
  });

  it('declares a question and upon turn end holds it in questions and notifies', async () => {
    await open(single());
    const id = await trigger();
    await t.engine.declareAsk(t.adapter.last.runId);
    t.adapter.last.tryStop();
    await t.engine.idle();
    expect(t.task(id)).toMatchObject({
      status: 'action-required',
      reason: 'question',
    });
    expect(t.adapter.last.closed).toBe(true);
    const title = `PR review ${localMinute(new Date('2026-12-11T00:00:00.000Z'))}`;
    expect(t.osNotices).toEqual([
      expect.objectContaining({
        kind: 'question',
        workflowName: 'PR review',
        node: 'Review',
        task: title,
      }),
    ]);
    expect(t.stream).toContainEqual({
      type: 'notification',
      notification: expect.objectContaining({ kind: 'question', taskId: id }),
    });
  });

  it('if no declaration is made, blocks twice and requests a declaration', async () => {
    await open(single());
    const id = await trigger();
    const run = t.adapter.last;
    expect(run.tryStop()).toBe(prompts.stopReminder);
    expect(run.tryStop()).toBe(prompts.stopReminder);
    expect(run.tryStop()).toBeNull();
    await t.engine.idle();
    expect(t.task(id)).toMatchObject({
      status: 'stopped',
      reason: 'undeclared',
      error: problems.noDeclaration(),
    });
    const events = await t.events(id);
    expect(
      events.filter((event) => event.kind === 'stop-blocked'),
    ).toMatchObject([{ count: 1 }, { count: 2 }]);
    expect(t.osNotices).toEqual([
      expect.objectContaining({ kind: 'undeclared' }),
    ]);
  });

  it('a turn that receives a declaration does not block the middle', async () => {
    await open(single());
    await trigger();
    await t.engine.declareAsk(t.adapter.last.runId);
    expect(t.adapter.last.handlers.onStop()).toBeNull();
  });

  it('requests declaration via message after turn if no stop hook', async () => {
    await open(single(), {
      adapters: [new FakeAdapter({ supports: { stopHook: false } })],
    });
    const id = await trigger();
    const run = t.adapter.last;
    run.turnEnd();
    run.turnEnd();
    expect(run.sent.slice(1)).toEqual([
      prompts.stopReminder,
      prompts.stopReminder,
    ]);
    expect(run.closed).toBe(false);
    run.turnEnd();
    await t.engine.idle();
    expect(run.closed).toBe(true);
    expect(t.task(id)).toMatchObject({
      status: 'stopped',
      reason: 'undeclared',
    });
  });

  it('ends turn after declaration even without stop hook', async () => {
    await open(single(), {
      adapters: [new FakeAdapter({ supports: { stopHook: false } })],
    });
    const id = await trigger();
    await t.engine.declareDone(t.adapter.last.runId, 'r');
    t.adapter.last.turnEnd();
    await t.engine.idle();
    expect(t.task(id)).toMatchObject({ status: 'finished', reason: 'done' });
  });

  it('stops with error if turn ends due to error', async () => {
    await open(single());
    const id = await trigger();
    await t.engine.declareDone(t.adapter.last.runId, 'r');
    t.adapter.last.turnFailed('Usage limit');
    await t.engine.idle();
    expect(t.task(id)).toMatchObject({
      status: 'stopped',
      reason: 'error',
      error: problems.turnFailed('Usage limit'),
    });
    expect(t.adapter.last.closed).toBe(true);
    expect((await t.events(id)).at(-2)).toMatchObject({
      kind: 'turn-end',
      ok: false,
      error: problems.turnFailed('Usage limit'),
    });
    expect(t.osNotices).toEqual([
      expect.objectContaining({
        kind: 'error',
        error: problems.turnFailed('Usage limit'),
      }),
    ]);
  });

  it('discards events from terminated processes', async () => {
    await open(single());
    const id = await trigger();
    const run = t.adapter.last;
    await finishTurn(run);
    const count = (await t.events(id)).length;
    run.text('Late text');
    run.emit({ type: 'closed', message: null });
    await t.engine.idle();
    expect(await t.events(id)).toHaveLength(count);
    expect(t.task(id)).toMatchObject({ status: 'finished', reason: 'done' });
  });

  it('treats process as completed after declaration and termination', async () => {
    await open(single());
    const id = await trigger();
    await t.engine.declareDone(t.adapter.last.runId, 'r');
    t.adapter.last.emit({ type: 'closed', message: 'exit 1' });
    await t.engine.idle();
    expect(t.task(id)).toMatchObject({ status: 'finished', reason: 'done' });
    expect(t.tasks.runs(id)[0]).toMatchObject({ status: 'done', result: 'r' });
  });

  it('stops with error if process ends without declaration', async () => {
    await open(single());
    const id = await trigger();
    await t.engine.declareAsk(t.adapter.last.runId);
    t.adapter.last.emit({ type: 'closed', message: 'killed' });
    await t.engine.idle();
    expect(t.task(id)).toMatchObject({
      status: 'stopped',
      reason: 'error',
      error: problems.processClosed('killed'),
    });
    expect(t.adapter.last.closed).toBe(true);
  });
});

describe('approves', () => {
  it('holds approval request until approved and notifies agent', async () => {
    await open(single());
    const id = await trigger();
    const { answer } = t.adapter.last.requestApproval('a1', 'Bash', {
      command: 'rm -rf build',
    });
    await t.engine.idle();
    expect(t.task(id)).toMatchObject({
      status: 'action-required',
      reason: 'approval',
      current: {
        approval: {
          id: 'a1',
          tool: 'Bash',
          input: { command: 'rm -rf build' },
        },
      },
    });
    expect(t.osNotices).toEqual([
      expect.objectContaining({
        kind: 'approval',
        tool: 'Bash',
      }),
    ]);

    const task = await t.engine.answerApproval(id, 'a1', true);
    expect(task.status).toBe('running');
    expect(task.current!.approval).toBeUndefined();
    await expect(answer).resolves.toBe(true);
    await t.engine.idle();
    expect(kinds((await t.events(id)).slice(-4))).toEqual([
      'approval-request',
      'status',
      'approval-answer',
      'status',
    ]);
  });

  it('asks one at a time if multiple requests arrive', async () => {
    await open(single());
    const id = await trigger();
    const first = t.adapter.last.requestApproval('a1', 'Bash');
    const second = t.adapter.last.requestApproval('a2', 'Write');
    await t.engine.idle();
    expect(t.task(id).current!.approval!.id).toBe('a1');
    await t.engine.answerApproval(id, 'a1', false);
    await t.engine.idle();
    await expect(first.answer).resolves.toBe(false);
    expect(t.task(id)).toMatchObject({
      status: 'action-required',
      reason: 'approval',
      current: { approval: { id: 'a2' } },
    });
    await t.engine.answerApproval(id, 'a2', true);
    await expect(second.answer).resolves.toBe(true);
  });

  it('keeps task in running state when agent takes request', async () => {
    await open(single());
    const id = await trigger();
    const request = t.adapter.last.requestApproval('a1', 'Bash');
    await t.engine.idle();
    request.withdraw();
    await t.engine.idle();
    expect(t.task(id).status).toBe('running');
    expect(t.task(id).current!.approval).toBeUndefined();
  });

  it('any response that is not a wait is classified as CONFLICT', async () => {
    await open(single());
    const id = await trigger();
    await expect(t.engine.answerApproval(id, 'a1', true)).rejects.toMatchObject(
      { code: 'CONFLICT' },
    );
    t.adapter.last.requestApproval('a1', 'Bash');
    await t.engine.idle();
    await expect(t.engine.answerApproval(id, 'zz', true)).rejects.toMatchObject(
      { code: 'CONFLICT' },
    );
    await expect(
      t.engine.answerApproval('nope', 'a1', true),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  it('maintains position while awaiting approval', async () => {
    await open(single(), { config: { maxConcurrentAgents: 1 } });
    await trigger('a');
    t.adapter.last.requestApproval('a1', 'Bash');
    const second = await trigger('b');
    expect(t.task(second).status).toBe('queued');
  });
});

describe('task token usage', () => {
  const report = (total: number) =>
    t.adapter.last.emit({ type: 'session-tokens', total });

  it('counts repeated reports and continued sessions once and persists the task total across restarts', async () => {
    await open(
      workflow([
        agentNode('n1'),
        agentNode('n2', { session: { mode: 'continue', from: 'n1' } }),
        agentNode('n3'),
      ]),
    );
    const id = await trigger();
    t.adapter.last.session('S1');
    report(1_100);
    report(1_100);
    report(2_500);
    await finishTurn(t.adapter.last);

    expect(t.adapter.last.options.resumeSessionId).toBe('S1');
    report(3_200);
    await finishTurn(t.adapter.last);
    t.adapter.last.session('S2');
    report(900);
    await finishTurn(t.adapter.last);
    expect(
      t.stream.filter((event) => event.type === 'task').at(-1)?.task,
    ).toMatchObject({
      status: 'finished',
      totalTokens: 4_100,
    });

    t = await t.restart();
    expect(t.engine.listTasks({ workflow: 'w' })[0]?.totalTokens).toBe(4_100);
    expect(t.tasks.runs(id).map((run) => run.sessionTokens)).toEqual([
      2_500, 3_200, 900,
    ]);
  });

  it('keeps reported usage on failure, retry and manual close without reordering on each update', async () => {
    await open(single());
    const id = await trigger();
    t.adapter.last.session('S1');
    report(400);
    t.adapter.last.turnFailed('Failure');
    await t.engine.idle();
    await t.engine.rerun(id);
    t.adapter.last.session('S2');
    await t.engine.idle();
    const updatedAt = t.task(id).updatedAt;
    t.clock.advance(5_000);
    report(600);
    await t.engine.idle();
    expect(t.task(id).updatedAt).toBe(updatedAt);
    expect(await t.engine.close(id)).toMatchObject({
      status: 'finished',
      reason: 'closed',
      totalTokens: 1_000,
    });
  });

  it('continues the counter after a question and treats a lower reading as a reset', async () => {
    await open(single());
    const id = await trigger();
    const run = t.adapter.last;
    run.session('S1');
    await t.engine.declareAsk(run.runId);
    report(3_000);
    run.tryStop();
    await t.engine.idle();
    t = await t.restart();
    await t.engine.sendMessage(id, run.runId, 'Continue');
    report(3_100);
    report(200);
    await finishTurn(t.adapter.last);
    expect(t.task(id).totalTokens).toBe(3_300);
  });

  it('leaves unknown usage absent instead of counting context size or invalid reports', async () => {
    await open(single());
    const id = await trigger();
    t.adapter.last.emit({
      type: 'context',
      usedTokens: 1_000,
      windowTokens: 50_000,
      model: null,
    });
    for (const value of [0, -1, NaN, Infinity, 1.5]) report(value);
    await finishTurn(t.adapter.last);
    expect(t.task(id)).not.toHaveProperty('totalTokens');
    expect(t.tasks.runs(id)[0]).not.toHaveProperty('sessionTokens');
  });
});

describe('estimated cost from the session total', () => {
  const turnEnds = async (id: string) =>
    (await t.events(id)).filter((event) => event.kind === 'turn-end');

  it("adds the difference between session cumulative cost and current execution to both current and task execution, and records the turn's cost at turn end", async () => {
    await open(single());
    const id = await trigger();
    const first = t.adapter.last;
    first.session('S1');
    await t.engine.declareAsk(first.runId);
    first.tryStop(0.3);
    await t.engine.idle();
    expect(t.task(id)).toMatchObject({
      status: 'action-required',
      reason: 'question',
      costUsd: 0.3,
      current: { costUsd: 0.3, sessionCostUsd: 0.3 },
    });

    await t.engine.sendMessage(
      id,
      t.task(id).current?.run ?? 'gone',
      'Here is my answer',
    );
    await t.engine.idle();
    const second = t.adapter.last;
    expect(second.options.resumeSessionId).toBe('S1');
    await t.engine.declareDone(second.runId, 'Result');
    second.tryStop(0.75);
    await t.engine.idle();

    expect(t.task(id)).toMatchObject({
      status: 'finished',
      reason: 'done',
      costUsd: 0.75,
    });
    // The cost from a turn that ends with completion is also recorded in the node execution log.
    expect(t.tasks.runs(id)).toMatchObject([
      { run: 'run_1', status: 'done', costUsd: 0.75, sessionCostUsd: 0.75 },
    ]);
    expect(await turnEnds(id)).toMatchObject([
      { ok: true, costUsd: 0.3 },
      { ok: true, costUsd: 0.45 },
    ]);
  });

  it("subsequent session counts the difference between current session and prior node execution record's cumulative value", async () => {
    await open(
      workflow([
        agentNode('n1'),
        agentNode('n2', { session: { mode: 'continue', from: 'n1' } }),
      ]),
    );
    const id = await trigger();
    const first = t.adapter.last;
    first.session('S1');
    await finishTurnWithCost(first, 0.4);
    const second = t.adapter.last;
    expect(second.options.resumeSessionId).toBe('S1');
    await finishTurnWithCost(second, 1);

    expect(t.task(id).costUsd).toBe(1);
    expect(t.tasks.runs(id)).toMatchObject([
      { node: 'n1', costUsd: 0.4, sessionCostUsd: 0.4 },
      { node: 'n2', costUsd: 0.6, sessionCostUsd: 1 },
    ]);
  });

  it("new session node counts independently of prior node's cumulative value", async () => {
    await open(workflow([agentNode('n1'), agentNode('n2')]));
    const id = await trigger();
    t.adapter.last.session('S1');
    await finishTurnWithCost(t.adapter.last, 0.4);
    t.adapter.last.session('S2');
    await finishTurnWithCost(t.adapter.last, 0.25);

    expect(t.task(id).costUsd).toBe(0.65);
    expect(t.tasks.runs(id)).toMatchObject([
      { node: 'n1', costUsd: 0.4 },
      { node: 'n2', costUsd: 0.25, sessionCostUsd: 0.25 },
    ]);
  });

  it('omits cost if not provided or zero', async () => {
    await open(single());
    const id = await trigger();
    t.adapter.last.session('S1');
    await t.engine.declareAsk(t.adapter.last.runId);
    t.adapter.last.tryStop(0);
    await t.engine.idle();
    await t.engine.sendMessage(id, t.task(id).current?.run ?? 'gone', 'Answer');
    await t.engine.idle();
    await finishTurn(t.adapter.last);

    const task = t.task(id);
    expect(task).toMatchObject({ status: 'finished', reason: 'done' });
    expect(task).not.toHaveProperty('costUsd');
    expect(task.current).not.toHaveProperty('costUsd');
    expect(task.current).not.toHaveProperty('sessionCostUsd');
    expect(t.tasks.runs(id)[0]).not.toHaveProperty('costUsd');
    expect(t.tasks.runs(id)[0]).not.toHaveProperty('sessionCostUsd');
    for (const event of await turnEnds(id)) {
      expect(event).not.toHaveProperty('costUsd');
    }
  });

  it('adds cost for turn that ended in error, and records the cost for retry execution that fails', async () => {
    await open(single());
    const id = await trigger();
    t.adapter.last.session('S1');
    t.adapter.last.turnFailed('Usage limit', 0.2);
    await t.engine.idle();
    expect(t.task(id)).toMatchObject({
      status: 'stopped',
      reason: 'error',
      costUsd: 0.2,
    });
    expect((await turnEnds(id)).at(-1)).toMatchObject({
      ok: false,
      error: problems.turnFailed('Usage limit'),
      costUsd: 0.2,
    });

    await t.engine.rerun(id);
    await t.engine.idle();
    expect(t.tasks.runs(id)).toMatchObject([
      { run: 'run_1', status: 'failed', session: 'S1', costUsd: 0.2 },
    ]);
    expect(t.task(id)).toMatchObject({
      costUsd: 0.2,
      current: { run: 'run_2' },
    });
    expect(t.task(id).current).not.toHaveProperty('costUsd');
  });
});

describe('last-event summary on the task', () => {
  it('records summary event by updating only memory summary and leaving updatedAt and task.json unchanged', async () => {
    await open(single());
    const id = await trigger();
    const before = t.task(id);
    t.clock.advance(5_000);
    t.adapter.last.text('I will take a look');
    await t.engine.idle();

    const last = {
      kind: 'text',
      text: 'I will take a look',
      at: '2026-12-11T00:00:05.000Z',
    };
    expect(t.task(id)).toEqual({ ...before, last });
    const file = JSON.parse(
      await readFile(path.join(t.taskDir(id), 'task.json'), 'utf8'),
    ) as unknown;
    // task.json omits the ID and workflow because the file path provides them.
    const stored: Partial<typeof before> = { ...before };
    delete stored.id;
    delete stored.workflow;
    expect(file).toEqual(stored);
    expect(t.stream.filter((event) => event.type === 'task').at(-1)).toEqual({
      type: 'task',
      task: before,
    });
  });

  it('summarizes tool call with name and key arguments, omits workspace path', async () => {
    await open(single());
    const id = await trigger();
    t.adapter.last.emit({
      type: 'tool',
      name: 'Edit',
      input: {
        file_path: path.join(t.tasks.workspaceDir(id), 'src', 'retry.ts'),
      },
      startsSubagent: false,
    });
    await t.engine.idle();
    expect(t.task(id).last).toMatchObject({
      kind: 'tool',
      text: `Edit ${path.join('src', 'retry.ts')}`,
    });
  });

  it('keeps question text for the current task and updates status when saving, preserving it even if reactivated', async () => {
    await open(single());
    const id = await trigger();
    const run = t.adapter.last;
    run.text('Which branch?');
    run.emit({
      type: 'tool',
      name: 'Bash',
      input: { command: 'yes-chef ask' },
      startsSubagent: false,
    });
    await t.engine.declareAsk(run.runId);
    run.tryStop();
    await t.engine.idle();
    const question = { kind: 'text', text: 'Which branch?' };
    expect(t.task(id)).toMatchObject({
      status: 'action-required',
      reason: 'question',
      last: question,
    });

    t = await t.restart();
    expect(t.task(id)).toMatchObject({
      status: 'action-required',
      reason: 'question',
      last: question,
    });
  });

  it('includes repository summary when saving a task', async () => {
    await open(single());
    const id = await trigger();
    t.adapter.last.text('I will remove the build directory');
    t.adapter.last.requestApproval('a1', 'Bash', { command: 'rm -rf build' });
    await t.engine.idle();

    const approval = { kind: 'approval', text: 'Bash rm -rf build' };
    expect(
      t.stream.filter((event) => event.type === 'task').at(-1),
    ).toMatchObject({
      task: { status: 'action-required', reason: 'approval', last: approval },
    });
    expect(t.stream).toContainEqual({
      type: 'task-event',
      taskId: id,
      event: expect.objectContaining({ kind: 'approval-request' }),
      last: expect.objectContaining(approval),
    });
  });

  it('summarizes user messages and omits events without a summary', async () => {
    await open(single());
    const id = await trigger();
    await t.engine.sendMessage(
      id,
      t.task(id).current?.run ?? 'gone',
      'Option A',
    );
    await t.engine.idle();
    expect(t.task(id).last).toMatchObject({ kind: 'user', text: 'Option A' });
    const created = t.stream.find(
      (event) =>
        event.type === 'task-event' && event.event.kind === 'task-created',
    );
    expect(created).not.toHaveProperty('last');
  });
});

describe('handles approval queue and process termination', () => {
  it('if canceled before first request is displayed, only records the next request', async () => {
    await open(single());
    const id = await trigger();
    const run = t.adapter.last;
    const first = run.requestApproval('one', 'Read');
    const next = run.requestApproval('two', 'Write');
    first.withdraw();
    await t.engine.idle();

    expect(await first.answer).toBe(false);
    expect(t.task(id).current?.approval?.id).toBe('two');
    expect(
      (await t.events(id))
        .filter((e) => e.kind === 'approval-request')
        .map((e) => e.id),
    ).toEqual(['two']);
    await expect(
      t.engine.answerApproval(id, 'one', true),
    ).rejects.toMatchObject({ code: 'CONFLICT' });
    await t.engine.answerApproval(id, 'two', true);
    expect(await next.answer).toBe(true);
  });

  it('rejects all pending requests from interrupted processes and passes turn to the next task once', async () => {
    await open(single(), { config: { maxConcurrentAgents: 1 } });
    const id = await trigger();
    const run = t.adapter.last;
    const first = run.requestApproval('one', 'Read');
    const second = run.requestApproval('two', 'Write');
    const queued = await trigger('2');
    const last = await trigger('3');
    await t.engine.interrupt(id);
    run.turnEnd(50);
    second.withdraw();
    await t.engine.idle();
    expect(await Promise.all([first.answer, second.answer])).toEqual([
      false,
      false,
    ]);
    expect(t.task(id)).toMatchObject({
      status: 'stopped',
      reason: 'interrupted',
    });
    expect(t.task(id).costUsd).toBeUndefined();
    expect(t.task(queued).status).toBe('running');
    expect(t.task(last).status).toBe('queued');
  });
});

it('returns failure handling and execution slot when adapter send throws an exception', async () => {
  await open(single(), { config: { maxConcurrentAgents: 1 } });
  t.adapter.sendError = new Error('Send failed');
  const id = await trigger();
  expect(t.task(id)).toMatchObject({
    status: 'stopped',
    reason: 'error',
    error: problems.turnFailed('Send failed'),
  });
  expect(t.adapter.last.closes).toBe(1);
  const next = await trigger();
  expect(t.task(next).status).toBe('running');
});
