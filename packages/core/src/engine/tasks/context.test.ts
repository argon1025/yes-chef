import { readdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  createTestEngine,
  type TestEngine,
} from '../../test-support/test-engine.js';
import {
  agentNode,
  reviewNode,
  conditionNode,
  pluginNode,
  workflow,
} from '../../test-support/workflows.js';
import type { AgentNode } from '@yes-chef/workflow';

let t: TestEngine;
afterEach(async () => {
  await t.cleanup();
});

async function start(
  definition = workflow([agentNode('plan'), agentNode('review')]),
) {
  t = await createTestEngine({ workflows: { w: definition } });
  const { id } = await t.engine.createTask('w', {
    trigger: 'manual',
    input: 'private input',
  });
  await t.engine.idle();
  return { id, run: t.adapter.last };
}

describe('workflow context of an active node', () => {
  it('shows the current task, shared folders and actual path through a branch without exposing payloads', async () => {
    const edges = [
      { from: 'plan', to: 'check' },
      { from: 'check', when: 'match', to: 'skip' },
      { from: 'check', when: 'default', to: 'review' },
      { from: 'review', to: 'send' },
    ];
    const definition = workflow(
      [
        agentNode('plan', { prompt: 'private prompt' }),
        conditionNode('check', 'plan', 'private comparison'),
        agentNode('skip'),
        agentNode('review', {
          session: { mode: 'continue', from: 'plan' },
        }),
        pluginNode('send', 'test/send', {
          profile: 'private profile',
          inputs: { message: { value: 'private value' } },
        }),
      ],
      { edges },
    );
    const { id, run } = await start(definition);
    const shared = join(t.paths.workflows, 'w', 'shared');
    const paths = { workspace: run.options.cwd, shared };
    expect(paths.workspace).toBe(join(t.taskDir(id), 'workspace'));
    expect(await t.engine.getRunContext(run.runId, 'summary')).toStrictEqual({
      workflow: { id: 'w', name: 'Test workflow' },
      task: {
        id,
        title: t.task(id).title,
        trigger: 'manual',
        status: 'running',
        progress: { done: 0, total: 4 },
      },
      node: {
        id: 'plan',
        name: 'plan node',
        round: 1,
        next: ['check'],
      },
      paths,
    });
    expect(await readdir(shared)).toEqual([]);
    run.session('private session');
    expect(await t.engine.declareDone(run.runId, 'private result')).toEqual({
      ok: true,
    });
    run.tryStop();
    await t.engine.idle();
    const current = t.adapter.last;
    const sharedRules = (prompt: string) =>
      prompt.split('\n\nNode metadata\n')[0];
    expect(sharedRules(current.options.systemPrompt)).toBe(
      sharedRules(run.options.systemPrompt),
    );
    expect(current.options.systemPrompt).toContain('"node":"review node"');
    expect(current.options.systemPrompt).not.toContain('"node":"plan node"');
    expect(current.options.systemPrompt).not.toContain('private');
    expect(current.sent[0]).not.toContain('private session');
    expect(current.options.cwd).toBe(paths.workspace);
    const summary = await t.engine.getRunContext(current.runId, 'summary');
    expect(summary).toMatchObject({
      task: { id, progress: { done: 2, total: 4 } },
      node: {
        id: 'review',
        name: 'review node',
        previous: 'check',
        next: ['send'],
        sessionFrom: 'plan',
      },
      paths,
    });
    const map = await t.engine.getRunContext(current.runId, 'map');
    expect(map).toStrictEqual({
      start: 'plan',
      current: 'review',
      completed: ['plan', 'check'],
      edges,
      nodes: [
        { id: 'plan', name: 'plan node', type: 'agent' },
        { id: 'check', name: 'check node', type: 'switch' },
        { id: 'skip', name: 'skip node', type: 'agent' },
        { id: 'review', name: 'review node', type: 'agent' },
        { id: 'send', name: 'send node', type: 'plugin' },
      ],
    });
    expect(JSON.stringify([summary, map])).not.toContain('private');
    expect(t.engine.getRunResult(current.runId, 'plan')).toEqual({
      name: 'plan node',
      result: 'private result',
    });
    for (const missing of ['check', 'skip', 'review', 'toString']) {
      expect(() => t.engine.getRunResult(current.runId, missing)).toThrow(
        expect.objectContaining({ code: 'NOT_FOUND' }),
      );
    }
    await expect(
      t.engine.getRunContext(run.runId, 'summary'),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
    expect(() => t.engine.getRunResult(run.runId, 'plan')).toThrow(
      expect.objectContaining({ code: 'NOT_FOUND' }),
    );
  });

  it('reports the pinned schema and explicit consumers without exposing their instructions', async () => {
    const { run } = await start(
      workflow([
        agentNode('plan'),
        conditionNode('when', 'plan.review', true),
        agentNode('review', {
          prompt: {
            template:
              'Private {{plan}} {{plan.details.id}} {{plan.details.id}} {{input}}',
          },
        }),
        pluginNode('echo', 'test/echo', {
          inputs: { text: 'plan.details.id' },
        }),
        pluginNode('other', 'test/echo', {
          inputs: { text: { value: 'plan' } },
        }),
      ]),
    );
    const consumers = {
      'plan.review': ['when'],
      plan: ['review'],
      'plan.details.id': ['review', 'echo'],
    };
    expect(await t.engine.getRunContext(run.runId, 'output')).toStrictEqual({
      node: 'plan',
      format: 'text',
      consumers,
    });
    const schema = {
      type: 'object',
      required: ['review'],
      properties: { review: { type: 'boolean' } },
    };
    t.workflows.edit('w', (definition) => {
      (definition.nodes[0] as AgentNode).output = schema;
    });
    expect(await t.engine.getRunContext(run.runId, 'output')).toStrictEqual({
      node: 'plan',
      format: 'text',
      consumers,
    });
    await expect(t.engine.declareDone(run.runId, 'text')).resolves.toEqual({
      ok: true,
    });
    await t.engine.createTask('w', { trigger: 'manual', input: 'new' });
    await t.engine.idle();
    const next = t.adapter.last.runId;
    expect(await t.engine.getRunContext(next, 'output')).toStrictEqual({
      node: 'plan',
      format: 'json',
      schema,
      consumers,
    });
    await expect(t.engine.declareDone(next, 'text')).rejects.toMatchObject({
      code: 'INVALID',
      diagnostic: { code: 'OUTPUT_NOT_JSON' },
    });
    await expect(
      t.engine.declareDone(next, '{"review":false}'),
    ).resolves.toEqual({ ok: true });
  });

  it('keeps task results isolated and preserves null results', async () => {
    const { run } = await start(
      workflow([
        agentNode('plan', { output: { type: 'null' } }),
        agentNode('review'),
      ]),
    );
    expect(await t.engine.declareDone(run.runId, 'null')).toEqual({ ok: true });
    run.tryStop();
    await t.engine.idle();
    const review = t.adapter.last;
    await t.engine.createTask('w', { trigger: 'manual', input: 'another' });
    await t.engine.idle();
    const other = t.adapter.last;
    expect(other.options.cwd).not.toBe(review.options.cwd);
    expect(t.engine.getRunResult(review.runId, 'plan')).toEqual({
      name: 'plan node',
      result: null,
    });
    expect(() => t.engine.getRunResult(other.runId, 'plan')).toThrow(
      expect.objectContaining({ code: 'NOT_FOUND' }),
    );
  });

  it('reports only the latest completion when a reviewed node runs again', async () => {
    const { id, run } = await start(
      workflow([agentNode('plan'), reviewNode(), agentNode('review')], {
        edges: [
          { from: 'plan', to: 'check' },
          { from: 'check', to: 'review' },
          { from: 'check', to: 'plan', repeat: { session: 'continue' } },
        ],
      }),
    );
    run.session('s');
    await t.engine.declareDone(run.runId, 'first');
    run.tryStop();
    await t.engine.idle();
    await t.engine.submitReview(id, t.task(id).current!.run, {
      action: 'repeat',
      input: { instruction: 'Revise' },
    });
    await t.engine.idle();
    const revision = t.adapter.last;
    expect(
      await t.engine.getRunContext(revision.runId, 'summary'),
    ).toMatchObject({ node: { id: 'plan', round: 2, sessionFrom: 'plan' } });
    expect(t.engine.getRunHistory(revision.runId, 1)).toMatchObject([
      { node: 'plan', result: 'first', round: { number: 1 } },
      { node: 'check', input: { instruction: 'Revise' } },
    ]);
    await t.engine.declareDone(revision.runId, 'second');
    revision.tryStop();
    await t.engine.idle();
    await t.engine.submitReview(id, t.task(id).current!.run, {
      action: 'finish',
    });
    await t.engine.idle();
    const current = t.adapter.last.runId;
    expect(() => t.engine.getRunHistory(current, 1)).toThrow(
      expect.objectContaining({ code: 'NOT_FOUND' }),
    );
    expect(
      t.tasks
        .runs(id)
        .filter((run) => run.node === 'plan')
        .map((run) => run.result),
    ).toEqual(['first', 'second']);
    expect(t.engine.getRunResult(current, 'plan')).toEqual({
      name: 'plan node',
      result: 'second',
    });
    expect(await t.engine.getRunContext(current, 'map')).toMatchObject({
      completed: ['plan', 'check'],
    });
  });

  it('does not require access to the shared folder for map or output queries', async () => {
    const { run } = await start();
    await writeFile(join(t.paths.workflows, 'w', 'shared'), 'existing file');
    await expect(
      t.engine.getRunContext(run.runId, 'summary'),
    ).rejects.toMatchObject({ code: 'CONFLICT' });
    expect(await t.engine.getRunContext(run.runId, 'map')).toMatchObject({
      current: 'plan',
    });
    expect(await t.engine.getRunContext(run.runId, 'output')).toMatchObject({
      node: 'plan',
      format: 'text',
    });
  });

  it('discards context when the turn ends during a read', async () => {
    const { run } = await start();
    const get = t.tasks.plan.bind(t.tasks);
    vi.spyOn(t.tasks, 'plan').mockImplementationOnce((key) => {
      run.turnEnd();
      return get(key);
    });
    await expect(
      t.engine.getRunContext(run.runId, 'map'),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });
});
