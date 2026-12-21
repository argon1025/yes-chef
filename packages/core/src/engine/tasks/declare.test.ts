import { prompts } from '../../prompts/index.js';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  createTestEngine,
  type TestEngine,
} from '../../test-support/test-engine.js';
import {
  agentNode,
  pluginNode,
  workflow,
} from '../../test-support/workflows.js';
import type { AgentNode } from '@yes-chef/workflow';

let t: TestEngine;
afterEach(async () => {
  await t.cleanup();
});

const output = {
  type: 'object',
  properties: { mine: { type: 'boolean' }, summary: { type: 'string' } },
  required: ['mine'],
};

async function start(patch: Partial<AgentNode> = {}) {
  t = await createTestEngine({
    workflows: { w: workflow([agentNode('n1', patch), agentNode('n2')]) },
  });
  const task = await t.engine.createTask('w', {
    trigger: 'manual',
    input: 'x',
  });
  await t.engine.idle();
  return { id: task.id, run: t.adapter.last };
}

describe('declareDone', () => {
  it('does not request retry or record rejection after turn ends during output validation', async () => {
    const { id, run } = await start({ output });
    const get = t.tasks.plan.bind(t.tasks);
    vi.spyOn(t.tasks, 'plan').mockImplementationOnce((key) => {
      run.turnEnd();
      return get(key);
    });
    await expect(t.engine.declareDone(run.runId, '{}')).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });
    await t.engine.idle();
    expect(
      (await t.events(id)).some((event) => event.kind === 'declare-rejected'),
    ).toBe(false);
  });

  it('reads and validates output using JSON schema', async () => {
    const { id, run } = await start({ output });
    await expect(
      t.engine.declareDone(run.runId, '{"mine": true, "summary": "Good"}\n'),
    ).resolves.toEqual({ ok: true });
    run.tryStop();
    await t.engine.idle();
    expect(t.tasks.runs(id)[0]!.result).toEqual({
      mine: true,
      summary: 'Good',
    });
    expect(
      (await t.events(id)).find((event) => event.kind === 'declared'),
    ).toMatchObject({
      state: 'done',
      result: { mine: true, summary: 'Good' },
      run: run.runId,
    });
  });

  it('rejects and logs when not JSON format', async () => {
    const { id, run } = await start({ output });
    const diagnostic = {
      code: 'OUTPUT_NOT_JSON',
      message: expect.stringContaining('The result is not JSON'),
      params: { detail: expect.any(String) },
    };
    await expect(
      t.engine.declareDone(run.runId, 'Looks good'),
    ).rejects.toMatchObject({ code: 'INVALID', diagnostic });
    await t.engine.idle();
    expect((await t.events(id)).at(-1)).toMatchObject({
      kind: 'declare-rejected',
      error: diagnostic,
    });
  });

  it('informs of mismatches and rejects when schema is violated', async () => {
    const { run } = await start({ output });
    await expect(
      t.engine.declareDone(run.runId, '{"summary": 3}'),
    ).rejects.toMatchObject({
      code: 'INVALID',
      diagnostic: expect.objectContaining({
        code: 'OUTPUT_SCHEMA',
        message: expect.stringMatching(/mine.*\/summary/),
        params: expect.objectContaining({ node: 'n1' }),
      }),
    });
    // Rejected declarations are not declarations, so prevent pausing.
    expect(run.handlers.onStop()).toBe(prompts.stopReminder);
  });

  it('returns the text with only the last newline removed if no output schema is provided', async () => {
    const { id, run } = await start();
    await t.engine.declareDone(run.runId, '  Result\n\n');
    run.tryStop();
    await t.engine.idle();
    expect(t.tasks.runs(id)[0]!.result).toBe('  Result\n');
  });

  it('keeps the run name and constraints from the pinned definition', async () => {
    const { id, run } = await start({ name: 'Release checks', output });
    t.workflows.edit('w', (definition) => {
      const first = definition.nodes[0] as AgentNode;
      first.name = 'Updated checks';
      delete first.output;
    });
    const error = {
      code: 'OUTPUT_SCHEMA',
      message: '/mine must be boolean',
      params: {
        node: 'n1',
        nodeName: 'Release checks',
        detail: [
          {
            code: 'value-type',
            message: '/mine must be boolean',
            params: { path: ['mine'], types: ['boolean'] },
          },
        ],
      },
    };
    await expect(
      t.engine.declareDone(run.runId, '{"mine":"yes"}'),
    ).rejects.toMatchObject({ diagnostic: error });
    expect((await t.events(id)).at(-1)).toMatchObject({
      kind: 'declare-rejected',
      error,
    });
  });

  it('keeps plain text output for a task created before the schema was changed', async () => {
    const { run } = await start();
    t.workflows.edit('w', (definition) => {
      (definition.nodes[0] as AgentNode).output = output;
    });
    await expect(t.engine.declareDone(run.runId, 'text')).resolves.toEqual({
      ok: true,
    });
  });

  it.each(['missing', 'replaced', 'unreadable'])(
    'uses the pinned plan even if the live agent definition is %s',
    async (problem) => {
      const { id, run } = await start({ output });
      if (problem === 'unreadable') t.workflows.breakFile('w', 'Broken file');
      else
        t.workflows.edit('w', (definition) => {
          if (problem === 'missing') definition.nodes.shift();
          else definition.nodes[0] = pluginNode('n1', 'test/echo');
        });
      await expect(
        t.engine.getRunContext(run.runId, 'output'),
      ).resolves.toMatchObject({ schema: output });
      await expect(
        t.engine.declareDone(run.runId, '{"mine":true}'),
      ).resolves.toEqual({ ok: true });
      run.tryStop();
      await t.engine.idle();
      expect(t.tasks.runs(id)[0]?.result).toEqual({ mine: true });
    },
  );

  it('updates node state at turn end, not at declaration time', async () => {
    const { id, run } = await start();
    await t.engine.declareDone(run.runId, 'r');
    expect(t.task(id).status).toBe('running');
    expect(t.tasks.runs(id)).toEqual([]);
  });

  it('keeps the last declaration as the winner in a turn', async () => {
    const { id, run } = await start();
    run.session('s1');
    await t.engine.declareDone(run.runId, 'First result');
    await t.engine.declareAsk(run.runId);
    run.tryStop();
    await t.engine.idle();
    expect(t.task(id)).toMatchObject({
      status: 'action-required',
      reason: 'question',
    });

    await t.engine.sendMessage(
      id,
      t.task(id).current?.run ?? 'gone',
      'Continue',
    );
    await t.engine.idle();
    const next = t.adapter.last;
    await t.engine.declareAsk(next.runId);
    await t.engine.declareDone(next.runId, 'Later result');
    next.tryStop();
    await t.engine.idle();
    expect(t.tasks.runs(id)[0]!.result).toBe('Later result');
  });

  it('rejects with NOT_FOUND if not currently executing a node', async () => {
    const { run } = await start();
    await expect(t.engine.declareDone('r-nope', 'x')).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });
    await t.engine.declareDone(run.runId, 'r');
    run.tryStop();
    await t.engine.idle();
    // A declaration received with the ID of a completed run.
    await expect(t.engine.declareDone(run.runId, 'x')).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });
    await expect(t.engine.declareAsk(run.runId)).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });
  });
});

describe('declareAsk', () => {
  it('keeps record of a question declaration', async () => {
    const { id, run } = await start();
    await expect(t.engine.declareAsk(run.runId)).resolves.toEqual({ ok: true });
    await t.engine.idle();
    expect((await t.events(id)).at(-1)).toMatchObject({
      kind: 'declared',
      state: 'ask',
    });
  });
});
