import { problems } from '../problems.js';
import { prompts } from '../../prompts/index.js';
import { readFile, readdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { PluginContext, PluginNodeDef } from '../../plugins/types.js';
import {
  testPlugin,
  fixedClock,
  type FakePlugin,
  type TestPluginPatch,
} from '../../test-support/fakes.js';
import {
  createTestEngine,
  deferred,
  kinds,
  type TestEngine,
} from '../../test-support/test-engine.js';
import {
  agentNode,
  composeNode,
  reviewNode,
  conditionNode,
  pluginNode,
  workflow,
} from '../../test-support/workflows.js';
import type { ConditionOp, WorkflowDefinition } from '@yes-chef/workflow';
import type { JsonValue } from '../../json.js';
import { localMinute } from '../local-time.js';

let t: TestEngine;
afterEach(async () => {
  await t.cleanup();
});

async function open(
  definition: WorkflowDefinition,
  plugins?: FakePlugin[],
): Promise<TestEngine> {
  t = await createTestEngine({ workflows: { w: definition }, plugins });
  return t;
}

async function trigger(input: unknown = 'PR-1'): Promise<string> {
  const task = await t.engine.createTask('w', {
    trigger: 'manual',
    input: input as string,
  });
  await t.engine.idle();
  return task.id;
}

async function finishAgent(
  result = 'Result',
  afterDeclaration?: () => void,
): Promise<void> {
  const run = t.adapter.last;
  expect(await t.engine.declareDone(run.runId, result)).toEqual({ ok: true });
  afterDeclaration?.();
  run.tryStop();
  await t.engine.idle();
}

describe('starts node', () => {
  it('local date and time are based on node start and distinguish responses and re-runs within the same execution', async () => {
    const clock = fixedClock(new Date(2026, 11, 15, 23, 59, 59).toISOString());
    const prompt = {
      template: '{{$now}}|{{$today}}|{{$now}}|{{$task.createdAt}}',
    };
    t = await createTestEngine({
      workflows: { w: workflow([agentNode('n', { prompt })]) },
      clock,
    });
    const id = await trigger();
    const first = t.adapter.last;
    const at = first.sent[0]!.match(/2026-12-15T23:59:59[+-]\d\d:\d\d/)![0];
    expect(Date.parse(at)).toBe(clock.now().getTime());
    expect(first.sent[0]).toContain(`${at}|2026-12-15|${at}|${at}`);

    first.session('S1');
    await t.engine.declareAsk(first.runId);
    first.tryStop();
    await t.engine.idle();
    clock.advance(2000);
    await t.engine.sendMessage(
      id,
      t.task(id).current?.run ?? 'gone',
      'Continue',
    );
    expect(t.adapter.last.runId).toBe(first.runId);
    expect(t.adapter.last.sent).toEqual(['Continue']);
    await t.engine.interrupt(id);
    await t.engine.rerun(id);
    const next = t.adapter.last;
    expect(next.runId).not.toBe(first.runId);
    const later = next.sent[0]!.match(/2026-12-16T00:00:01[+-]\d\d:\d\d/)![0];
    expect(next.sent[0]).toContain(`${later}|2026-12-16|${later}|${at}`);
  });

  it('separates task-specific directories from workflow-shared folders and retains files on re-run', async () => {
    const prompt = {
      template:
        '{{$task.id}}|{{$task.title}}|{{$workflow.name}}|{{$node.name}}|{{$task.workspace}}|{{$workflow.shared}}',
    };
    const definition = workflow([
      agentNode('task', { prompt, permission: 'default' }),
    ]);
    t = await createTestEngine({
      workflows: { w: definition, other: definition },
    });
    const ids = await Promise.all([trigger(), trigger()]);
    const third = await t.engine.createTask('other', {
      trigger: 'manual',
      input: 'PR-2',
    });
    for (const id of [...ids, third.id]) {
      const task = t.task(id);
      const root = join(t.paths.workflows, task.workflow);
      const cwd = join(root, 'tasks', id, 'workspace');
      const run = t.adapter.runs.find((r) => r.runId === task.current!.run)!;
      expect(run.options).toMatchObject({ cwd, permissionMode: 'default' });
      expect(run.sent[0]).toContain(
        [
          id,
          task.title,
          definition.name,
          'task node',
          cwd,
          join(root, 'shared'),
        ].join('|'),
      );
    }
    const [a, b] = ids;
    const file = join(t.tasks.workspaceDir(a), 'result.md');
    const shared = join(t.paths.workflows, 'w', 'shared', 'guide.md');
    await writeFile(shared, 'Shared');
    await writeFile(file, 'Private');
    await t.engine.interrupt(a);
    await t.engine.rerun(a);
    expect(await readFile(shared, 'utf8')).toBe('Shared');
    expect(await readFile(file, 'utf8')).toBe('Private');
    expect(await readdir(t.tasks.workspaceDir(b))).toEqual([]);
    expect(await readdir(join(t.paths.workflows, 'other', 'shared'))).toEqual(
      [],
    );
  });

  it('includes conditions and plugins along with base variables, trigger inputs, and prior results', async () => {
    const def = workflow(
      [
        conditionNode('c', '$trigger.on', 'manual'),
        pluginNode('task', 'test/echo', {
          inputs: { text: '$workflow.shared' },
        }),
        pluginNode('p', 'test/echo', {
          inputs: {
            text: {
              template:
                '{{$node.name}}|{{task.text}}|{{$task.workspace}}|{{input}}',
            },
          },
        }),
      ],
      {
        edges: [
          { from: 'c', when: 'match', to: 'task' },
          { from: 'task', to: 'p' },
        ],
      },
    );
    await open(def);
    const id = await trigger('{{$now}}');
    expect(t.engine.getTask(id).results['p']?.result).toEqual({
      text: [
        'p node',
        join(t.paths.workflows, 'w', 'shared'),
        t.tasks.workspaceDir(id),
        '{{$now}}',
      ].join('|'),
    });
  });

  it('keeps file unchanged if exists in shared path and stops at node', async () => {
    await open(
      workflow([
        agentNode('a'),
        agentNode('b', { prompt: { template: '{{$workflow.shared}}' } }),
      ]),
    );
    const id = await trigger();
    const file = join(t.paths.workflows, 'w', 'shared');
    await writeFile(file, 'Existing file');
    await finishAgent();
    expect(t.task(id)).toMatchObject({
      status: 'stopped',
      reason: 'error',
      current: { node: 'b' },
      error: { code: 'SHARED_UNAVAILABLE' },
    });
    expect(t.adapter.runs).toHaveLength(1);
    expect(await readFile(file, 'utf8')).toBe('Existing file');
  });

  it('continues if the live definition becomes unreadable after declaration', async () => {
    await open(workflow([agentNode('n1'), agentNode('n2')]));
    const id = await trigger();
    await finishAgent('Result', () =>
      t.workflows.breakFile('w', 'Broken file'),
    );
    expect(t.task(id)).toMatchObject({
      status: 'running',
      current: { node: 'n2' },
    });
  });

  it('returns error if next node not defined', async () => {
    await open(
      workflow([agentNode('n1')], { edges: [{ from: 'n1', to: 'ghost' }] }),
    );
    const id = await trigger();
    await finishAgent();
    expect(t.task(id)).toMatchObject({
      status: 'stopped',
      reason: 'error',
      error: problems.nodeMissing('ghost'),
    });
  });

  it('uses the original prompt at node start', async () => {
    await open(workflow([agentNode('n1'), agentNode('n2')]));
    await trigger();
    t.workflows.edit('w', (definition) => {
      definition.nodes[1] = agentNode('n2', { prompt: 'Updated prompt' });
    });
    await finishAgent();
    expect(t.adapter.last.sent[0]).toContain('n2 instruction');
  });
});

describe('after completion', () => {
  it('waits on user input and notifies once', async () => {
    await open(workflow([agentNode('n1'), composeNode(), agentNode('n2')]));
    const id = await trigger();
    await finishAgent();
    expect(t.task(id)).toMatchObject({
      status: 'action-required',
      reason: 'question',
      current: { node: 'check', composition: { question: 'Choose a result' } },
    });
    expect(t.osNotices).toEqual([
      expect.objectContaining({ kind: 'question' }),
    ]);
  });

  it('uses the pinned input definition at completion', async () => {
    await open(workflow([agentNode('n1'), agentNode('n2')]));
    const id = await trigger();
    t.workflows.edit('w', (definition) => {
      definition.nodes.splice(1, 0, composeNode());
      definition.edges = [
        { from: 'n1', to: 'check' },
        { from: 'check', to: 'n2' },
      ];
    });
    await finishAgent();
    expect(t.task(id)).toMatchObject({
      status: 'running',
      current: { node: 'n2' },
    });
  });

  it('task ends and last execution remains if no next node', async () => {
    await open(workflow([agentNode('n1')]));
    const id = await trigger();
    await finishAgent();
    expect(t.task(id)).toMatchObject({
      status: 'finished',
      reason: 'done',
      current: { node: 'n1', done: true },
    });
    expect(t.osNotices).toEqual([]);
  });

  it('continues from the pinned plan when the live node is removed', async () => {
    await open(
      workflow([agentNode('n1', { name: 'Review' }), agentNode('n2')]),
    );
    const id = await trigger();
    await finishAgent('Result', () =>
      t.workflows.edit('w', (definition) => {
        definition.nodes.shift();
        definition.edges = [];
        definition.start = 'n2';
      }),
    );
    expect(t.task(id)).toMatchObject({
      status: 'running',
      current: { node: 'n2' },
    });
    expect(t.tasks.runs(id)).toMatchObject([{ node: 'n1', status: 'done' }]);
    expect(t.osNotices).toEqual([]);
  });
});

describe('plugin node', () => {
  const summary = {
    type: 'object',
    properties: { summary: { type: 'string' } },
  };
  const plugins = (patch: TestPluginPatch) => [testPlugin(patch)];
  type Execute = PluginNodeDef['execute'];

  it('returns input as text and passes it to execute, then validates the returned value against the output schema', async () => {
    const execute = vi.fn<Execute>(({ input }) => ({
      text: `Received: ${String(input['text'])}`,
    }));
    await open(
      workflow([
        agentNode('n1', { output: summary }),
        pluginNode('p1', 'test/echo', {
          name: 'Undo',
          inputs: { text: 'n1' },
        }),
      ]),
      plugins({ nodes: { echo: { execute } } }),
    );
    const id = await trigger();
    await finishAgent('{"summary": "Summary"}');

    expect(execute).toHaveBeenCalledOnce();
    const [args, ctx] = execute.mock.calls[0]!;
    expect(args).toEqual({ input: { text: '{"summary":"Summary"}' } });
    expect(ctx.task).toEqual({
      id,
      workflow: 'w',
      workspace: t.tasks.workspaceDir(id),
    });
    expect(ctx.signal.aborted).toBe(false);
    expect(t.task(id)).toMatchObject({ status: 'finished', reason: 'done' });
    expect(t.tasks.runs(id)[1]).toMatchObject({
      node: 'p1',
      nodeName: 'Undo',
      type: 'plugin',
      status: 'done',
      result: { text: 'Received: {"summary":"Summary"}' },
    });
    const events = await t.events(id);
    expect(kinds(events).slice(-5)).toEqual([
      'node-start',
      'plugin-start',
      'plugin-end',
      'node-end',
      'status',
    ]);
    const start = events.find((event) => event.kind === 'plugin-start');
    expect(start).toMatchObject({
      use: 'test/echo',
      input: { text: '{"summary":"Summary"}' },
      node: 'p1',
    });
    expect(start).not.toHaveProperty('profile');
    expect(events.find((event) => event.kind === 'plugin-end')).toMatchObject({
      ok: true,
    });
    // Only runs.jsonl stores the result, so node-end omits it.
    const end = events.filter((event) => event.kind === 'node-end').at(-1);
    expect(end).toEqual({
      seq: expect.any(Number),
      at: expect.any(String),
      kind: 'node-end',
      node: 'p1',
      run: t.tasks.runs(id)[1]!.run,
      status: 'done',
    });
  });

  it('returns string template input as text by substituting reference values into the text', async () => {
    const execute = vi.fn<Execute>(({ input }) => ({
      text: input['text'] ?? '',
    }));
    await open(
      workflow([
        agentNode('n1', { output: summary }),
        pluginNode('p1', 'test/echo', {
          inputs: {
            text: { template: '[{{ input }}] {{n1.summary}} / {{n1}}' },
          },
        }),
      ]),
      plugins({ nodes: { echo: { execute } } }),
    );
    const id = await trigger();
    await finishAgent('{"summary": "Summary"}');

    expect(execute.mock.calls[0]![0]).toEqual({
      input: { text: '[PR-1] Summary / {"summary":"Summary"}' },
    });
    expect(t.task(id)).toMatchObject({ status: 'finished', reason: 'done' });
  });

  it('keeps input and reference unchanged if reference value is missing and skips execution', async () => {
    const execute = vi.fn<Execute>(() => ({ text: '' }));
    await open(
      workflow([
        agentNode('n1', { name: 'Code review' }),
        pluginNode('p1', 'test/echo', {
          inputs: { text: { template: '{{n1}} {{n1.summary}}' } },
        }),
      ]),
      plugins({ nodes: { echo: { execute } } }),
    );
    const id = await trigger();
    await finishAgent('Text result');

    expect(execute).not.toHaveBeenCalled();
    expect(t.task(id)).toMatchObject({
      status: 'stopped',
      reason: 'error',
      current: { node: 'p1' },
      error: {
        message:
          'Input "text": Cannot read property "summary" in reference "Code review.summary" because the result of node "Code review" is not an object.',
      },
    });
  });

  it('discards returned value if no output schema is present and does not record results', async () => {
    const execute = vi.fn<Execute>(() => ({ ignored: true }));
    await open(
      workflow([
        agentNode('n1'),
        pluginNode('m1', 'test/notify', {
          inputs: { title: { value: 'Done' } },
        }),
        agentNode('n2'),
      ]),
      plugins({ nodes: { notify: { execute } } }),
    );
    const id = await trigger();
    await finishAgent('Fix complete');

    expect(execute).toHaveBeenCalledOnce();
    const run = t.tasks.runs(id)[1]!;
    expect(run).toMatchObject({ node: 'm1', type: 'plugin', status: 'done' });
    expect(run).not.toHaveProperty('result');
    const end = (await t.events(id)).filter(
      (event) => event.kind === 'node-end' && event.node === 'm1',
    );
    expect(end).toEqual([expect.objectContaining({ status: 'done' })]);
    expect(end[0]).not.toHaveProperty('result');
    expect(t.engine.getTask(id).results).not.toHaveProperty('m1');
    // Nodes that do not produce results are skipped. The result from the most recent node that produces a result
    // becomes the previous result.
    expect(t.adapter.last.sent).toEqual([
      prompts.nodeStart({
        input: 'PR-1',
        previous: { node: 'n1 node', result: 'Fix complete' },
        prompt: 'n2 instruction',
      }),
    ]);
  });

  it('sends OS notification and screen alert, and logs the notification', async () => {
    await open(
      workflow([
        agentNode('n1'),
        pluginNode('m1', 'test/notify', {
          inputs: { title: { value: 'Done' }, body: 'n1' },
        }),
      ]),
    );
    const id = await trigger();
    await finishAgent('Fix complete');

    const notice = {
      kind: 'node',
      title: 'Done',
      body: 'Fix complete',
      taskId: id,
      workflow: 'w',
    };
    expect(t.osNotices).toEqual([notice]);
    expect(t.stream).toContainEqual({
      type: 'notification',
      notification: notice,
    });
    expect(t.task(id)).toMatchObject({ status: 'finished', reason: 'done' });
    const events = await t.events(id);
    expect(kinds(events).slice(-6)).toEqual([
      'node-start',
      'plugin-start',
      'notify',
      'plugin-end',
      'node-end',
      'status',
    ]);
    expect(events.find((event) => event.kind === 'notify')).toMatchObject({
      title: 'Done',
      body: 'Fix complete',
      node: 'm1',
    });
  });

  describe('ctx.updateTask', () => {
    /** A node that updates the task title based on the input title, similar to chef-core/set-title. */
    const rename = (
      execute: Execute = async ({ input }, ctx) => {
        await ctx.updateTask({ title: input['title'] as string });
      },
    ) =>
      plugins({
        nodes: {
          rename: {
            name: 'Change title',
            input: {
              type: 'object',
              properties: { title: { type: 'string' } },
              required: ['title'],
            },
            execute,
          },
        },
      });
    const made = `Test workflow ${localMinute(new Date('2026-12-11T00:00:00.000Z'))}`;
    /**
     * Input passed to a node that has changed the execute action. It only needs to pass through the input schema.
     */
    const unused = { inputs: { title: { value: 'Unused' } } };

    it('updates task title, records the node execution, and displays the update', async () => {
      await open(
        workflow([
          pluginNode('m1', 'test/rename', {
            inputs: { title: { template: ' {{input}}\n  task ' } },
          }),
          agentNode('n2'),
        ]),
        rename(),
      );
      const id = await trigger('PROJ-123');

      expect(t.task(id).title).toBe('PROJ-123 task');
      const events = await t.events(id);
      const order = kinds(events);
      const start = order.indexOf('plugin-start');
      expect(order.slice(start, start + 4)).toEqual([
        'plugin-start',
        'title',
        'plugin-end',
        'node-end',
      ]);
      const changed = events.find((event) => event.kind === 'title');
      expect(changed).toMatchObject({
        title: 'PROJ-123 task',
        previous: made,
        run: t.tasks.runs(id)[0]!.run,
        node: 'm1',
      });
      expect(t.stream).toContainEqual({
        type: 'task',
        task: expect.objectContaining({ id, title: 'PROJ-123 task' }),
      });
      // The updated title persists even after being turned off again.
      await t.engine.idle();
      t = await t.restart();
      expect(t.task(id).title).toBe('PROJ-123 task');
    });

    it('keeps previous result passed directly when inserting a node that does not produce output', async () => {
      await open(
        workflow([
          agentNode('n1'),
          pluginNode('m1', 'test/rename', {
            inputs: { title: { value: 'New title' } },
          }),
          agentNode('n2'),
        ]),
        rename(),
      );
      const id = await trigger();
      await finishAgent('Fix complete');

      expect(t.task(id).title).toBe('New title');
      expect(t.adapter.last.sent).toEqual([
        prompts.nodeStart({
          input: 'PR-1',
          previous: { node: 'n1 node', result: 'Fix complete' },
          prompt: 'n2 instruction',
        }),
      ]);
    });

    it('keeps title unchanged if title is missing or empty after cleanup or matches current title', async () => {
      await open(
        workflow([pluginNode('m1', 'test/rename', unused)]),
        rename(async (_args, ctx) => {
          await ctx.updateTask({});
          await ctx.updateTask({ title: ' \n ' });
          await ctx.updateTask({ title: ` ${made}\n` });
        }),
      );
      const id = await trigger();

      expect(t.task(id)).toMatchObject({
        status: 'finished',
        reason: 'done',
        title: made,
      });
      expect(kinds(await t.events(id))).not.toContain('title');
    });

    it('rejects if title is not text and throws as-is from plugin', async () => {
      await open(
        workflow([pluginNode('m1', 'test/rename', unused)]),
        rename(async (_args, ctx) => {
          await ctx.updateTask({ title: 3 } as unknown as { title: string });
        }),
      );
      const id = await trigger();

      expect(t.task(id)).toMatchObject({
        status: 'stopped',
        reason: 'error',
        title: made,
        error: { message: 'Task title must be a string.' },
      });
      expect(kinds(await t.events(id))).not.toContain('title');
    });

    it('silently discards when called after interruption or node completion', async () => {
      const pending = deferred<JsonValue>();
      const received: PluginContext[] = [];
      await open(
        workflow([pluginNode('m1', 'test/rename', unused), agentNode('n2')]),
        rename((_args, ctx) => {
          received.push(ctx);
          return received.length === 1 ? pending.promise : undefined;
        }),
      );
      const id = await trigger();
      await t.engine.interrupt(id);
      await expect(
        received[0]!.updateTask({ title: 'Title after interruption' }),
      ).resolves.toBeUndefined();

      // If the context from a node executed after a re-run is called too late, it will be discarded.
      await t.engine.rerun(id);
      await t.engine.idle();
      expect(t.task(id).current).toMatchObject({ node: 'n2' });
      await received[1]!.updateTask({ title: 'Title after completion' });
      pending.resolve(null);
      await t.engine.idle();

      expect(t.task(id).title).toBe(made);
      expect(kinds(await t.events(id))).not.toContain('title');
    });
  });

  it('passes value from selected plugin profile and records only plugin profile ID', async () => {
    const execute = vi.fn<Execute>(() => undefined);
    await open(
      workflow([
        pluginNode('s1', 'test/send', {
          profile: 'profile_1',
          inputs: { message: { value: 'Hello' } },
        }),
      ]),
      plugins({ nodes: { send: { execute } } }),
    );
    const profile = await t.engine.createProfile({
      plugin: 'test',
      type: 'bot',
      name: 'Team bot',
      values: { token: 's3cret-token', server: 'https://chat' },
    });
    expect(profile.id).toBe('profile_1');
    const id = await trigger();

    expect(execute.mock.calls[0]![0]).toEqual({
      input: { message: 'Hello' },
      profile: { token: 's3cret-token', server: 'https://chat' },
    });
    expect(t.task(id)).toMatchObject({ status: 'finished', reason: 'done' });
    const events = await t.events(id);
    expect(events.find((event) => event.kind === 'plugin-start')).toMatchObject(
      {
        use: 'test/send',
        profile: 'profile_1',
      },
    );
    expect(JSON.stringify(events)).not.toContain('s3cret-token');
    expect(JSON.stringify(t.stream)).not.toContain('s3cret-token');
    expect(JSON.stringify(t.logs)).not.toContain('s3cret-token');
  });

  it.each([
    [
      'missing selection',
      undefined,
      () => problems.profileNotChosen('test/send'),
    ],
    [
      'unknown profile',
      'profile_9',
      () => problems.profileMissing('profile_9'),
    ],
    [
      'wrong profile type',
      'profile_1',
      () =>
        problems.profileMismatch(
          { id: 'profile_1', name: 'Other value' },
          'test/send',
        ),
    ],
  ])('halts without executing %s', async (_name, profile, reason) => {
    const execute = vi.fn<Execute>(() => undefined);
    await open(
      workflow([
        pluginNode('s1', 'test/send', {
          ...(profile !== undefined && { profile }),
          inputs: { message: { value: 'Hello' } },
        }),
      ]),
      plugins({
        profiles: {
          other: { name: 'Other type', schema: { type: 'object' } },
        },
        nodes: { send: { execute } },
      }),
    );
    await t.engine.createProfile({
      plugin: 'test',
      type: 'other',
      name: 'Other value',
      values: {},
    });
    const id = await trigger();

    expect(t.task(id)).toMatchObject({
      status: 'stopped',
      reason: 'error',
      error: reason(),
    });
    expect(execute).not.toHaveBeenCalled();
    expect(t.osNotices).toEqual([expect.objectContaining({ kind: 'error' })]);
  });

  it('halts without execution if required secret is empty in plugin profile', async () => {
    const execute = vi.fn<Execute>(() => undefined);
    await open(
      workflow([
        pluginNode('s1', 'test/send', {
          profile: 'profile_1',
          inputs: { message: { value: 'Hello' } },
        }),
      ]),
      plugins({ nodes: { send: { execute } } }),
    );
    await t.engine.createProfile({
      plugin: 'test',
      type: 'bot',
      name: 'Team bot',
      values: { server: 'https://chat' },
      withoutSecrets: true,
    });
    const id = await trigger();

    expect(t.task(id)).toMatchObject({
      status: 'stopped',
      reason: 'error',
      error: problems.profileSecretMissing(
        { id: 'profile_1', name: 'Team bot' },
        ['token'],
      ),
    });
    expect(execute).not.toHaveBeenCalled();
  });

  it('reveals node error if node does not exist in loaded plugin or plugin cannot be read', async () => {
    await open(workflow([pluginNode('p1', 'nope/send')]), [
      testPlugin(),
      { id: 'broken', error: 'Could not load the module' },
    ]);
    for (const use of ['nope/send', 'test/nope', 'broken/send']) {
      t.workflows.put('w', workflow([pluginNode('p1', use)]));
      const id = await trigger();
      expect(t.task(id)).toMatchObject({
        status: 'stopped',
        reason: 'error',
        error: problems.pluginNodeMissing(use),
      });
    }
  });

  it('halts without execution if no connected value', async () => {
    const execute = vi.fn<Execute>(() => ({ text: '' }));
    await open(
      workflow([
        pluginNode('p1', 'test/echo', { inputs: { text: 'n9.text' } }),
      ]),
      plugins({ nodes: { echo: { execute } } }),
    );
    const id = await trigger();

    expect(t.task(id)).toMatchObject({
      status: 'stopped',
      reason: 'error',
      error: { message: expect.stringContaining('"text"') },
    });
    expect(execute).not.toHaveBeenCalled();
  });

  it('returns an error if input does not match input schema', async () => {
    const execute = vi.fn<Execute>(() => undefined);
    await open(
      workflow([
        pluginNode('s1', 'test/send', {
          profile: 'profile_1',
          inputs: { target: { value: 'team' } },
        }),
      ]),
      plugins({ nodes: { send: { execute } } }),
    );
    await t.engine.createProfile({
      plugin: 'test',
      type: 'bot',
      name: 'Bot',
      values: { token: 't' },
    });
    const id = await trigger();

    expect(t.task(id)).toMatchObject({ status: 'stopped', reason: 'error' });
    expect(t.task(id).error).toEqual(
      problems.pluginInput('test/send', [
        {
          code: 'value-required',
          message: "(root) must have required property 'message'",
          params: { path: ['message'] },
        },
      ]),
    );
    expect(execute).not.toHaveBeenCalled();
  });

  it('a node without an input schema accepts empty input', async () => {
    const execute = vi.fn<Execute>(() => undefined);
    await open(
      workflow([pluginNode('p1', 'test/ping')]),
      plugins({ nodes: { ping: { execute } } }),
    );
    const id = await trigger();

    expect(execute.mock.calls[0]![0]).toEqual({ input: {} });
    expect(t.task(id)).toMatchObject({ status: 'finished', reason: 'done' });
  });

  it('returns an error if returned value does not match output schema', async () => {
    await open(
      workflow([pluginNode('p1', 'test/echo')]),
      plugins({ nodes: { echo: { execute: () => ({ text: 3 }) } } }),
    );
    const id = await trigger();

    const reason = problems.pluginOutput('test/echo', [
      {
        code: 'value-type',
        message: '/text must be string',
        params: { path: ['text'], types: ['string'] },
      },
    ]);
    expect(t.task(id)).toMatchObject({
      status: 'stopped',
      reason: 'error',
      error: reason,
    });
    expect(
      (await t.events(id)).find((event) => event.kind === 'plugin-end'),
    ).toMatchObject({ ok: false, error: reason });
    expect(t.tasks.runs(id)).toEqual([]);
  });

  it.each([
    [
      'when it throws',
      () => {
        throw new Error('Token expired');
      },
    ],
    ['when it rejects', () => Promise.reject(new Error('Token expired'))],
  ] as [string, Execute][])(
    'executes and throws an error due to %s message',
    async (_name, execute) => {
      await open(
        workflow([pluginNode('p1', 'test/echo')]),
        plugins({ nodes: { echo: { execute } } }),
      );
      const id = await trigger();

      expect(t.task(id)).toMatchObject({
        status: 'stopped',
        reason: 'error',
        error: { code: 'PLUGIN_ERROR', message: 'Token expired' },
      });
      expect(
        (await t.events(id)).find((event) => event.kind === 'plugin-end'),
      ).toMatchObject({
        ok: false,
        error: { code: 'PLUGIN_ERROR', message: 'Token expired' },
      });
      expect(t.osNotices).toEqual([expect.objectContaining({ kind: 'error' })]);
    },
  );

  it('when no message is thrown, logs plugin failed', async () => {
    await open(
      workflow([pluginNode('p1', 'test/echo')]),
      plugins({
        nodes: {
          echo: {
            execute: () => {
              throw new Error('');
            },
          },
        },
      }),
    );
    const id = await trigger();

    expect(t.task(id).error).toEqual(problems.pluginFailed('test/echo'));
  });

  it('shows the plugin result in an explicit user review', async () => {
    await open(
      workflow([
        pluginNode('p1', 'test/echo', { inputs: { text: 'input' } }),
        composeNode('check', { type: 'object' }),
        {
          type: 'end',
          id: 'end',
          name: 'End',
          outcome: 'done',
          result: 'check',
        },
      ]),
    );
    const id = await trigger();
    expect(t.task(id)).toMatchObject({
      status: 'action-required',
      reason: 'question',
      current: { node: 'check', composition: { question: 'Choose a result' } },
    });
    await t.engine.submitComposition(id, t.task(id).current!.run, {
      ref: {
        runID: t.tasks.runs(id).findLast((r) => r.result !== undefined)!.run,
        path: '',
      },
    });
    expect(t.task(id).reason).toBe('done');
  });

  it('signals ctx.signal on interruption and stops immediately, discarding late results', async () => {
    const pending = deferred<JsonValue>();
    let ctx: PluginContext | undefined;
    await open(
      workflow([pluginNode('p1', 'test/echo'), agentNode('n2')]),
      plugins({
        nodes: {
          echo: {
            execute: (_args, received) => {
              ctx = received;
              return pending.promise;
            },
          },
        },
      }),
    );
    const id = await trigger();
    expect(t.task(id).status).toBe('running');

    await t.engine.interrupt(id);
    expect(ctx?.signal.aborted).toBe(true);
    expect(t.task(id)).toMatchObject({
      status: 'stopped',
      reason: 'interrupted',
      error: problems.interruptedByUser(),
    });

    await ctx?.notify({ title: 'Late notification' });
    pending.resolve({ text: 'Late result' });
    await t.engine.idle();
    expect(t.task(id)).toMatchObject({
      status: 'stopped',
      reason: 'interrupted',
    });
    expect(t.tasks.runs(id)).toEqual([]);
    expect(t.adapter.runs).toEqual([]);
    expect(t.osNotices).toEqual([]);
    expect(kinds(await t.events(id))).not.toContain('plugin-end');
  });

  it('on reexecution, discards late results from prior execution and uses new execution results', async () => {
    const first = deferred<JsonValue>();
    let calls = 0;
    await open(
      workflow([pluginNode('p1', 'test/echo')]),
      plugins({
        nodes: {
          echo: {
            execute: () =>
              ++calls === 1 ? first.promise : { text: 'New result' },
          },
        },
      }),
    );
    const id = await trigger();
    await t.engine.interrupt(id);
    await t.engine.rerun(id);
    await t.engine.idle();
    first.resolve({ text: 'Late result' });
    await t.engine.idle();

    expect(t.task(id)).toMatchObject({ status: 'finished', reason: 'done' });
    expect(t.tasks.runs(id).map((run) => [run.status, run.result])).toEqual([
      ['cancelled', undefined],
      ['done', { text: 'New result' }],
    ]);
  });
});

describe('condition node', () => {
  const branching = () =>
    workflow(
      [
        agentNode('n1', {
          output: { type: 'object', properties: { mine: { type: 'boolean' } } },
        }),
        conditionNode('c1', 'n1.mine', true, { name: 'Is this my PR?' }),
        agentNode('yes'),
        agentNode('no'),
      ],
      {
        edges: [
          { from: 'n1', to: 'c1' },
          { from: 'c1', when: 'match', to: 'yes' },
          { from: 'c1', when: 'default', to: 'no' },
        ],
      },
    );

  it('compares value and sends true/false branch, does not retain result', async () => {
    await open(branching());
    const id = await trigger();
    await finishAgent('{"mine": false}');
    expect(t.task(id).current).toMatchObject({ node: 'no' });
    const runs = t.tasks.runs(id);
    expect(runs[1]).toMatchObject({
      node: 'c1',
      type: 'switch',
      status: 'done',
    });
    expect(runs[1]).not.toHaveProperty('result');
    const events = await t.events(id);
    expect(events.find((event) => event.kind === 'switch')).toMatchObject({
      left: false,
      branch: 'default',
    });
    const end = events.find(
      (event) => event.kind === 'node-end' && event.node === 'c1',
    );
    expect(end).toMatchObject({ status: 'done' });
    expect(end).not.toHaveProperty('result');
    expect(t.engine.getTask(id).results).not.toHaveProperty('c1');
    // Agent nodes after a branch inherit the result from the node before the condition as the previous result.
    expect(t.adapter.last.sent).toEqual([
      prompts.nodeStart({
        input: 'PR-1',
        previous: { node: 'n1 node', result: { mine: false } },
        prompt: 'no instruction',
      }),
    ]);
  });

  it('returns an error if no value to compare is provided, referencing the node name', async () => {
    await open(branching());
    const id = await trigger();
    await finishAgent('{}');
    expect(t.task(id)).toMatchObject({
      status: 'stopped',
      reason: 'error',
      current: { node: 'c1' },
      error: {
        message:
          'Reference "n1 node.mine" points to a missing property "mine" in the result of node "n1 node".',
      },
    });
    expect(t.osNotices).toEqual([expect.objectContaining({ kind: 'error' })]);
  });

  it('keeps the agent node from receiving the previous result if no prior result exists', async () => {
    await open(
      workflow([conditionNode('c1', 'input', 'go'), agentNode('n2')], {
        edges: [{ from: 'c1', when: 'match', to: 'n2' }],
      }),
    );
    const id = await trigger('go');
    expect(t.tasks.runs(id)).toMatchObject([{ node: 'c1', status: 'done' }]);
    expect(t.tasks.runs(id)[0]).not.toHaveProperty('result');
    expect(t.task(id).current!.node).toBe('n2');
    expect(t.adapter.last.sent).toEqual([
      prompts.nodeStart({
        input: 'go',
        prompt: 'n2 instruction',
      }),
    ]);
  });

  it('stops with an error if pointing to a node that does not produce a result', async () => {
    await open(
      workflow([
        agentNode('n1'),
        pluginNode('m1', 'test/notify', {
          name: 'Notify',
          inputs: { title: { value: 'Done' } },
        }),
        conditionNode('c1', 'm1', 'Fix complete'),
      ]),
    );
    const id = await trigger();
    await finishAgent('Fix complete');
    expect(t.task(id)).toMatchObject({
      status: 'stopped',
      reason: 'error',
      current: { node: 'c1' },
      error: {
        message:
          'Reference "Notify" has no value because node "Notify" produces no result.',
      },
    });
  });

  /** Definition that only changes the condition in `branching()`. */
  const branchingWith = (op: ConditionOp, right?: JsonValue) => {
    const definition = branching();
    definition.nodes[1] = conditionNode('c1', 'n1.mine', right, { op });
    return definition;
  };

  it('treats empty as a value with no properties and records it when no comparison value is provided', async () => {
    await open(branchingWith('empty'));
    const id = await trigger();
    await finishAgent('{}');
    expect(t.task(id).current).toMatchObject({ node: 'yes' });
    const events = await t.events(id);
    const condition = events.find((event) => event.kind === 'switch');
    expect(condition).toMatchObject({ branch: 'match' });
    expect(condition).not.toHaveProperty('left');
    expect(condition).not.toHaveProperty('right');
  });

  it('stops with an error if empty points to a property of a text result', async () => {
    const definition = branchingWith('not-empty');
    definition.nodes[0] = agentNode('n1');
    await open(definition);
    const id = await trigger();
    await finishAgent('Review text');
    expect(t.task(id)).toMatchObject({
      status: 'stopped',
      reason: 'error',
      current: { node: 'c1' },
      error: {
        message:
          'Cannot read property "mine" in reference "n1 node.mine" because the result of node "n1 node" is not an object.',
      },
    });
  });

  it('stops with an error if the operation cannot match the expected format', async () => {
    await open(branchingWith('gt', '3'));
    const id = await trigger();
    await finishAgent('{"mine": true}');
    expect(t.task(id)).toMatchObject({
      status: 'stopped',
      reason: 'error',
      current: { node: 'c1' },
      error: {
        message:
          'Numeric comparisons require numbers or numeric strings. The left operand cannot be converted to a number: true',
      },
    });
  });
});

describe('handles string template prompt for agent node', () => {
  const research = {
    type: 'object',
    properties: { url: { type: 'string' }, count: { type: 'number' } },
  };

  it('renders the input and previous result once when the template already includes both', async () => {
    await open(
      workflow([
        agentNode('n1', { name: 'Research', output: research }),
        agentNode('n2', { name: 'Summarize' }),
        agentNode('n3', {
          name: 'Confirm',
          prompt: {
            template:
              'Visit {{n1.url}}. Count: {{ n1.count }}, research: {{n1}}, input: {{input}}, summary: {{n2}}',
          },
        }),
      ]),
    );
    const id = await trigger();
    await finishAgent('{"url": "https://example.com/pr/1", "count": 2}');
    await finishAgent('Summarized text');

    expect(t.adapter.last.sent).toEqual([
      'Visit https://example.com/pr/1. Count: 2, research: {"url":"https://example.com/pr/1","count":2}, input: PR-1, summary: Summarized text',
    ]);
    const prompt = (await t.events(id)).filter(
      (event) => event.kind === 'prompt',
    );
    expect(prompt.at(-1)).toMatchObject({
      text: expect.stringContaining('Visit https://example.com/pr/1'),
    });
  });

  it('does not repeat direct input fields or discard sibling fields, literal dotted keys or nested objects', async () => {
    await open(
      workflow(
        [
          agentNode('n1', {
            prompt: {
              template: 'Read {{input.body}} {{input.a.b}} {{input.user.name}}',
            },
          }),
        ],
        { input: { type: 'object' } },
      ),
    );
    const input = {
      body: 'unique draft',
      'a.b': 'literal',
      user: { name: 'Dana', id: 7 },
      flag: false,
      count: 0,
      extra: null,
    };
    const id = await trigger(input);
    expect(t.adapter.last.sent).toEqual([
      prompts.nodeStart({
        prompt: 'Read unique draft literal Dana',
        input: { user: input.user, flag: false, count: 0, extra: null },
      }),
    ]);
    expect(t.task(id).input).toEqual(input);
  });

  it('omits an empty input section when the template renders all fields', async () => {
    await open(
      workflow(
        [agentNode('n1', { prompt: { template: 'Read {{input.body}}' } })],
        { input: { type: 'object' } },
      ),
    );
    await trigger({ body: 'draft' });
    expect(t.adapter.last.sent).toEqual(['Read draft']);
  });

  it('keeps the full context when a template uses a single property', async () => {
    await open(
      workflow([
        agentNode('n1', { output: research }),
        agentNode('n2', { prompt: { template: 'Check {{n1.url}}' } }),
      ]),
    );
    await trigger('PR-2');
    await finishAgent('{"url":"example","count":2}');
    expect(t.adapter.last.sent).toEqual([
      prompts.nodeStart({
        input: 'PR-2',
        previous: { node: 'n1 node', result: { url: 'example', count: 2 } },
        prompt: 'Check example',
      }),
    ]);
  });

  it('preserves {{ }} in text prompts without expanding them', async () => {
    await open(
      workflow([
        agentNode('n1', { output: research }),
        agentNode('n2', { prompt: 'Write {{n1.url}} to insert the value.' }),
      ]),
    );
    await trigger();
    await finishAgent('{"url": "https://example.com"}');

    expect(t.adapter.last.sent).toEqual([
      prompts.nodeStart({
        input: 'PR-1',
        previous: {
          node: 'n1 node',
          result: { url: 'https://example.com' },
        },
        prompt: 'Write {{n1.url}} to insert the value.',
      }),
    ]);
  });

  it('returns agent only if value is available', async () => {
    await open(
      workflow(
        [
          agentNode('n1', {
            output: {
              type: 'object',
              properties: { mine: { type: 'boolean' } },
            },
          }),
          conditionNode('c1', 'n1.mine', true),
          agentNode('fix', { name: 'Fix' }),
          agentNode('report', {
            name: 'Report',
            prompt: { template: 'Report {{fix}}' },
          }),
        ],
        {
          edges: [
            { from: 'n1', to: 'c1' },
            { from: 'c1', when: 'match', to: 'fix' },
            { from: 'c1', when: 'default', to: 'report' },
            { from: 'fix', to: 'report' },
          ],
        },
      ),
    );
    const id = await trigger();
    await finishAgent('{"mine": false}');

    expect(t.adapter.runs).toHaveLength(1);
    expect(t.task(id)).toMatchObject({
      status: 'stopped',
      reason: 'error',
      current: { node: 'report', nodeName: 'Report', type: 'agent' },
      error: {
        message:
          'Could not resolve a value in the prompt. Reference "Fix" has no value because node "Fix" has not run.',
      },
    });
    expect(t.osNotices).toEqual([expect.objectContaining({ kind: 'error' })]);
    const events = await t.events(id);
    expect(kinds(events).slice(-2)).toEqual(['node-start', 'status']);
    expect(events.at(-2)).toMatchObject({ node: 'report', type: 'agent' });

    // Even on re-execution, the same rules are applied, and it halts again if the value is missing.
    await t.engine.rerun(id);
    await t.engine.idle();
    expect(t.adapter.runs).toHaveLength(1);
    expect(t.task(id)).toMatchObject({
      status: 'stopped',
      reason: 'error',
      current: { node: 'report' },
    });
    expect(t.tasks.runs(id).at(-1)).toMatchObject({
      node: 'report',
      status: 'failed',
    });
  });
});

it('uses the recorded result for bindings, handoff and CLI after a completed plugin is replaced', async () => {
  await open(
    workflow([
      pluginNode('source', 'test/echo', {
        inputs: { text: 'input' },
      }),
      composeNode('check', { type: 'object' }),
      agentNode('review', { prompt: { template: 'Review {{source.text}}' } }),
    ]),
  );
  const id = await trigger('PR-1');
  expect(t.task(id).reason).toBe('question');
  t.workflows.edit('w', (definition) => {
    definition.nodes[0] = pluginNode('source', 'test/notify', {
      inputs: { title: 'input' },
    });
  });
  await t.engine.submitComposition(id, t.task(id).current!.run, {
    ref: {
      runID: t.tasks.runs(id).findLast((r) => r.result !== undefined)!.run,
      path: '',
    },
  });
  await t.engine.idle();
  const { runId, sent } = t.adapter.last;
  const result = { text: 'PR-1' };
  expect(t.engine.getRunResult(runId, 'source')).toEqual({
    name: 'source node',
    result,
  });
  expect(sent).toEqual([
    prompts.nodeStart({
      input: 'PR-1',
      previous: { node: 'Compose', result },
      prompt: 'Review PR-1',
    }),
  ]);
});

describe('tracks progress', () => {
  it('tracks progress at start, end, and when task completes', async () => {
    await open(workflow([agentNode('n1'), agentNode('n2'), agentNode('n3')]));
    const id = await trigger();
    expect(t.task(id).progress).toEqual({ done: 0, total: 3 });

    await finishAgent();
    expect(t.task(id)).toMatchObject({
      current: { node: 'n2' },
      progress: { done: 1, total: 3 },
    });

    await finishAgent();
    expect(t.task(id)).toMatchObject({
      current: { node: 'n3' },
      progress: { done: 2, total: 3 },
    });

    await finishAgent();
    expect(t.task(id)).toMatchObject({
      status: 'finished',
      reason: 'done',
      progress: { done: 3, total: 3 },
    });
  });

  it('returns full branch when moving from long branch to short branch', async () => {
    await open(
      workflow(
        [
          agentNode('n1', {
            output: {
              type: 'object',
              properties: { mine: { type: 'boolean' } },
            },
          }),
          conditionNode('c1', 'n1.mine', true),
          agentNode('yes'),
          agentNode('yes2'),
          agentNode('no'),
        ],
        {
          edges: [
            { from: 'n1', to: 'c1' },
            { from: 'c1', when: 'match', to: 'yes' },
            { from: 'yes', to: 'yes2' },
            { from: 'c1', when: 'default', to: 'no' },
          ],
        },
      ),
    );
    const id = await trigger();
    expect(t.task(id).progress).toEqual({ done: 0, total: 4 });

    await finishAgent('{"mine": false}');
    expect(t.task(id)).toMatchObject({
      current: { node: 'no' },
      progress: { done: 2, total: 3 },
    });

    await finishAgent();
    expect(t.task(id)).toMatchObject({
      status: 'finished',
      reason: 'done',
      progress: { done: 3, total: 3 },
    });
  });

  it('counts the review once and rewinds progress for revisions', async () => {
    await open(
      workflow([agentNode('n1'), reviewNode(), agentNode('n2')], {
        edges: [
          { from: 'n1', to: 'check' },
          { from: 'check', to: 'n2' },
          { from: 'check', to: 'n1', repeat: { session: 'continue' } },
        ],
      }),
    );
    const id = await trigger();
    await finishAgent();
    expect(t.task(id)).toMatchObject({
      status: 'action-required',
      reason: 'question',
      progress: { done: 1, total: 3 },
    });
    await t.engine.submitReview(id, t.task(id).current!.run, {
      action: 'repeat',
      input: { instruction: 'Revise' },
    });
    await t.engine.idle();
    expect(t.task(id)).toMatchObject({
      current: { node: 'n1' },
      progress: { done: 0, total: 3 },
    });
  });

  it('invites a review only after the second repeat of the same loop, including after completion', async () => {
    await open(
      workflow([agentNode('draft'), reviewNode(), agentNode('send')], {
        edges: [
          { from: 'draft', to: 'check' },
          { from: 'check', to: 'send' },
          { from: 'check', to: 'draft', repeat: { session: 'new' } },
        ],
      }),
    );
    const id = await trigger();
    for (const instruction of ['One change', 'One more']) {
      await finishAgent();
      expect(t.task(id).improvementAt).toBeNull();
      await t.engine.submitReview(id, t.task(id).current!.run, {
        action: 'repeat',
        input: { instruction },
      });
      await t.engine.idle();
    }
    const signal = t.task(id).improvementAt;
    expect(signal).toBeTruthy();
    await finishAgent();
    await t.engine.submitReview(id, t.task(id).current!.run, {
      action: 'finish',
    });
    await t.engine.idle();
    await finishAgent();
    expect(t.task(id)).toMatchObject({
      status: 'finished',
      improvementAt: signal,
    });
  });

  it('preserves progress across live edits', async () => {
    await open(workflow([agentNode('n1'), agentNode('n2')]));
    const id = await trigger();
    expect(t.task(id).progress).toEqual({ done: 0, total: 2 });

    t.workflows.put(
      'w',
      workflow([
        agentNode('n1'),
        agentNode('n2'),
        pluginNode('n3', 'test/echo'),
      ]),
    );
    await finishAgent();
    expect(t.task(id).progress).toEqual({ done: 1, total: 2 });
  });

  it('keeps progress when the live definition is unreadable', async () => {
    await open(workflow([agentNode('n1'), agentNode('n2')]));
    const id = await trigger();
    await finishAgent('Result', () =>
      t.workflows.breakFile('w', 'Broken file'),
    );
    expect(t.task(id)).toMatchObject({
      status: 'running',
      progress: { done: 1, total: 2 },
    });
  });

  it('keeps last progress as is for user-completed tasks', async () => {
    await open(workflow([agentNode('n1'), agentNode('n2')]));
    const id = await trigger();
    await finishAgent();
    expect(t.task(id).progress).toEqual({ done: 1, total: 2 });

    await t.engine.close(id);
    await t.engine.idle();
    expect(t.task(id)).toMatchObject({
      status: 'finished',
      reason: 'closed',
      progress: { done: 1, total: 2 },
    });
  });
});
