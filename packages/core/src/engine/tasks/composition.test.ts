import { afterEach, describe, it, expect } from 'vitest';
import { writeFile, symlink, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import {
  fileSchema,
  atPointer,
  joinPointer,
  WorkflowGraph,
  type Draft,
  type WorkflowDefinition,
  type SessionPolicy,
  type JsonValue,
} from '@yes-chef/workflow';
import {
  createTestEngine,
  type TestEngine,
} from '../../test-support/test-engine.js';
import {
  agentNode,
  pluginNode,
  composeNode,
  reviewNode,
  workflow,
} from '../../test-support/workflows.js';
import { validateWorkflow } from '../../workflow/validate.js';
import { assemble } from './composition.js';

import { activeRuns } from './journal.js';
import type { RunRecord } from '../../records.js';

const text = { type: 'string' };
const names = { type: 'array', items: text };
const files = { type: 'array', items: fileSchema() };
const source = {
  type: 'object',
  properties: { alternatives: names, art: files },
  required: ['art'],
};
const output = {
  type: 'object',
  properties: {
    body: text,
    cover: fileSchema(),
    photos: { ...files, minItems: 1 },
    extra: { type: 'object', properties: { labels: names } },
  },
  required: ['body', 'cover', 'photos'],
  additionalProperties: false,
};
const end = {
  id: 'finish',
  type: 'end',
  name: 'Done',
  outcome: 'done',
  result: 'compose',
} as const;
const input = composeNode('compose', output);
function design(session: SessionPolicy = 'new') {
  const def = workflow([
    agentNode('write', { output: source }),
    agentNode('check'),
    reviewNode('inspect'),
    input,
    end,
  ]);
  def.edges.push({ from: 'inspect', to: 'write', repeat: { session } });
  return def;
}
let t: TestEngine;
let id: string;
const current = () => t.task(id).current!;
const ref = (runID: string, path = '') => ({ ref: { runID, path } });
const send = (draft: Draft) =>
  t.engine.submitComposition(id, current().run, draft);
async function begin(def = design()) {
  t = await createTestEngine({
    workflows: { w: def },
    validate: validateWorkflow,
  });
  expect((await t.engine.validateWorkflow(def)).errors).toEqual([]);
  id = (await t.engine.createTask('w', { trigger: 'manual', input: 'Weekend' }))
    .id;
  await t.engine.idle();
}
async function finish(result: JsonValue) {
  const r = t.adapter.last;
  r.session(r.options.resumeSessionId ?? r.runId);
  await t.engine.declareDone(
    r.runId,
    typeof result === 'string' ? result : JSON.stringify(result),
  );
  r.tryStop();
  await t.engine.idle();
  return t.tasks.runs(id).find((step) => step.run === r.runId)!;
}
const image = (path: string) => ({ name: 'Slide', path });
async function write(path: string, value: string) {
  await writeFile(join(t.tasks.workspaceDir(id), path), value);
  return image(path);
}
afterEach(async () => {
  await t?.cleanup();
});

describe('independent human steps', () => {
  it('composes a new output from multiple producers without any loop', async () => {
    await begin(
      workflow([
        agentNode('write', {
          output: { type: 'object', properties: { options: names } },
        }),
        agentNode('draw', { output: files }),
        input,
        agentNode('deliver'),
      ]),
    );
    const first = await finish({ options: ['Alpha', 'Bravo'] });
    const second = await finish([
      await write('one.png', 'a'),
      await write('two.png', 'b'),
    ]);
    expect(current().round).toBeUndefined();
    expect(current().review).toBeUndefined();
    expect(current().composition?.schema).toEqual(output);
    await expect(
      t.engine.submitReview(id, current().run, { action: 'finish' }),
    ).rejects.toMatchObject({ code: 'CONFLICT' });
    await send({
      fields: {
        body: ref(first.run, '/options/1'),
        cover: ref(second.run, '/0'),
        photos: { items: [ref(second.run, '/1')] },
      },
    });
    await t.engine.idle();
    expect(t.engine.getTask(id).results.compose?.result).toMatchObject({
      body: 'Bravo',
      cover: { id: second.files![0]!.id },
      photos: [{ id: second.files![1]!.id }],
    });
    expect(t.adapter.last.sent[0]).toContain('Bravo');
    expect(t.adapter.last.sent[0]).toContain('read-only snapshots');
    expect(t.adapter.last.sent[0]).not.toContain('Alpha');
    await finish('Delivered');
  });
  it('continues after a review with only the accepted pass available to normal references', async () => {
    const def = workflow([
      agentNode('intro'),
      agentNode('a'),
      agentNode('b'),
      reviewNode('inspect'),
      agentNode('deliver'),
    ]);
    def.edges.push({ from: 'inspect', to: 'a', repeat: { session: 'new' } });
    await begin(def);
    const before = await finish('Shared');
    await finish('A1');
    await finish('B1');
    await expect(
      t.engine.submitReview(id, current().run, {
        action: 'repeat',
        input: {
          targets: [{ ...ref(before.run), message: 'Outside this interval' }],
        },
      }),
    ).rejects.toMatchObject({ code: 'INVALID' });
    await t.engine.submitReview(id, current().run, {
      action: 'repeat',
      input: { instruction: 'Next' },
    });
    await t.engine.idle();
    await finish('A2');
    await finish('B2');
    const request = current().run;
    await t.engine.submitReview(id, request, { action: 'finish' });
    await t.engine.idle();
    expect(t.adapter.last.sent[0]).toContain('B2');
    expect(t.adapter.last.sent[0]).not.toContain('A2');
    expect(t.adapter.last.sent[0]).not.toContain('B1');
    const run = t.adapter.last.runId;
    expect(t.engine.getRunResult(run, 'intro')).toMatchObject({
      result: 'Shared',
    });
    expect(t.engine.getRunResult(run, 'a')).toMatchObject({ result: 'A2' });
    expect(t.engine.getRunResult(run, 'b')).toMatchObject({ result: 'B2' });
    expect(t.engine.getTask(id).results.inspect).toBeUndefined();
    expect(
      t.engine
        .getRunHistory(run)
        .filter((e) => e.node === 'b')
        .map((e) => e.result),
    ).toEqual(['B1', 'B2']);
    await expect(
      t.engine.submitReview(id, request, { action: 'finish' }),
    ).rejects.toMatchObject({ code: 'CONFLICT' });
    await finish('Sent');
  });
});

describe('round output contract', () => {
  it.each(['new', 'continue', 'compact'] as const)(
    'resolves explicit template bindings for every %s pass',
    async (session) => {
      const def = workflow([
        agentNode('make', {
          prompt: {
            template:
              'Pass {{$round.number}}. Request {{$round.input}}. Journal {{$history}}',
          },
        }),
        reviewNode('inspect'),
        { ...end, result: 'make' },
      ]);
      def.edges.push({ from: 'inspect', to: 'make', repeat: { session } });
      await begin(def);
      expect(t.adapter.last.sent[0]).toContain(
        'Pass 1. Request Weekend. Journal []',
      );
      await finish('First choice');
      await t.engine.submitReview(id, current().run, {
        action: 'repeat',
        input: { instruction: 'Try again' },
      });
      await t.engine.idle();
      const prompt = t.adapter.last.sent[0]!;
      expect(prompt).toContain('Pass 2. Request');
      expect(prompt).toContain('Try again');
      expect(prompt).toContain('First choice');
      expect(prompt).not.toContain('## Current request');
      await finish('Second choice');
      await t.engine.submitReview(id, current().run, { action: 'finish' });
      expect(t.engine.getTask(id).results.make?.result).toBe('Second choice');
    },
  );

  it.each([
    {
      fixed: false,
      rule: 'allows ten files to become seven when the array length is unrestricted',
    },
    {
      fixed: true,
      rule: 'requires ten files on every pass when minItems and maxItems are both ten',
    },
  ])('$rule', async ({ fixed }) => {
    const art = fixed ? { ...files, minItems: 10, maxItems: 10 } : files;
    const schema = {
      type: 'object',
      properties: { caption: text, art },
      required: ['caption', 'art'],
      additionalProperties: false,
    };
    const def = workflow([
      agentNode('make', { output: schema }),
      reviewNode('review'),
      agentNode('deliver'),
    ]);
    def.edges.push({
      from: 'review',
      to: 'make',
      repeat: { session: 'new' },
    });
    await begin(def);
    const batch = (count: number, tag: string) =>
      Promise.all(
        Array.from({ length: count }, (_, i) => write(i + '.png', tag + i)),
      );
    const contract = await t.engine.getRunContext(current().run, 'output');
    const first = await finish({
      caption: 'First',
      art: await batch(10, 'first'),
    });
    const target = { ...ref(first.run, '/art/0'), message: 'New colors' };
    await t.engine.submitReview(id, current().run, {
      action: 'repeat',
      input: { targets: [target] },
    });
    await t.engine.idle();
    expect(await t.engine.getRunContext(current().run, 'output')).toEqual(
      contract,
    );
    const invalid = async (value: JsonValue) => {
      await expect(
        t.engine.declareDone(current().run, JSON.stringify(value)),
      ).rejects.toMatchObject({
        code: 'INVALID',
        diagnostic: { code: 'OUTPUT_SCHEMA' },
      });
      expect(current().declared).toBeUndefined();
    };
    await invalid({ caption: 'Missing media' });
    const seven = await batch(7, 'second');
    await invalid({ art: seven });
    if (fixed) await invalid({ caption: 'Too few', art: seven });
    const next = await finish({
      caption: 'Second',
      art: fixed ? await batch(10, 'second') : seven,
    });
    expect(next.files).toHaveLength(fixed ? 10 : 7);
    const old = new Set(first.files!.map((file) => file.id));
    expect(next.files!.some((file) => old.has(file.id))).toBe(false);
    await expect(
      t.engine.submitReview(id, current().run, {
        action: 'repeat',
        input: { targets: [target] },
      }),
    ).rejects.toMatchObject({ code: 'INVALID' });
    await t.engine.submitReview(id, current().run, { action: 'finish' });
    await t.engine.idle();
    const prompt = t.adapter.last.sent[0]!;
    expect(prompt).toContain('Second');
    for (const file of next.files!)
      expect(prompt).toContain(JSON.stringify(file.id));
    for (const file of first.files!)
      expect(prompt).not.toContain(JSON.stringify(file.id));
    expect(t.engine.getRunResult(current().run, 'make').result).toEqual(
      next.result,
    );
    await finish('Delivered');
  });
  it('checks annotated file text against the reviewed snapshot after a restart', async () => {
    const def = workflow([
      agentNode('write', { output: files }),
      reviewNode('review'),
      { ...end, result: 'write' },
    ]);
    def.edges.push({ from: 'review', to: 'write', repeat: { session: 'new' } });
    await begin(def);
    const sent = await finish([await write('notes.md', 'Draft title')]);
    await write('notes.md', 'Other title');
    t = await t.restart();
    const annotate = (quote: string) =>
      t.engine.submitReview(id, current().run, {
        action: 'repeat',
        input: {
          targets: [
            {
              ...ref(sent.run, '/0'),
              message: 'Replace this',
              location: { kind: 'text', start: 0, end: 5, quote },
            },
          ],
        },
      });
    await expect(annotate('Other')).rejects.toMatchObject({ code: 'INVALID' });
    await annotate('Draft');
    await t.engine.idle();
    expect(t.adapter.last.sent[0]).toContain('Draft');
    await finish([await write('notes.md', 'New title')]);
    await t.engine.submitReview(id, current().run, { action: 'finish' });
    expect(t.task(id).status).toBe('finished');
  });
});

describe('compose from the task journal', () => {
  it.each(['new', 'continue', 'compact'] as const)(
    'emits a different schema from two nodes in two rounds with %s sessions',
    async (mode) => {
      await begin(design(mode));
      const one = await finish({
        alternatives: ['One', 'Two', 'Two'],
        art: [
          await write('a.png', 'a'),
          await write('b.png', 'b'),
          await write('c.png', 'c'),
        ],
      });
      const check = await finish('First report');
      expect(current().review).toMatchObject({ start: 'write' });
      expect(current().composition).toBeUndefined();
      const request = current().run;
      const draft = {
        fields: {
          body: ref(one.run, '/alternatives/2'),
          cover: ref(one.run, '/art/0'),
          photos: { items: [ref(one.run, '/art/1'), ref(one.run, '/art/2')] },
        },
      };
      const target = {
        ...ref(one.run, '/art/1'),
        message: 'Enlarge the title',
        location: {
          kind: 'area' as const,
          x: 0.1,
          y: 0.25,
          width: 0.5,
          height: 0.6,
        },
      };
      await t.engine.submitReview(id, request, {
        action: 'repeat',
        input: { targets: [target] },
      });
      await t.engine.idle();
      const next = t.adapter.last;
      expect(next.options.resumeSessionId).toBe(
        mode === 'new' ? undefined : one.run,
      );
      expect(next.compacts).toBe(Number(mode === 'compact'));
      expect(next.sent[0]).toContain('Enlarge the title');
      expect(next.sent[0]).toContain(one.files![1]!.id);
      expect(next.sent[0]).not.toContain(one.files![0]!.id);
      expect(next.sent[0]!.includes('Weekend')).toBe(mode === 'new');
      expect(t.engine.getRunHistory(next.runId, 1).map((r) => r.node)).toEqual([
        'write',
        'check',
        'inspect',
      ]);
      expect(t.engine.getTask(id).results).toEqual({});
      const two = await finish({ art: [await write('b.png', 'b2')] });
      expect(t.adapter.last.options.resumeSessionId).toBe(
        mode === 'new' ? undefined : check.run,
      );
      expect(t.adapter.last.sent[0]).toContain(two.files![0]!.id);
      await finish('Second report');
      expect(current().round).toEqual({ loop: 'inspect', number: 2 });
      t = await t.restart();
      expect(current().review?.start).toBe('write');
      await expect(
        t.engine.submitReview(id, request, { action: 'finish' }),
      ).rejects.toMatchObject({ code: 'CONFLICT' });
      await t.engine.submitReview(id, current().run, { action: 'finish' });
      expect(current().round).toBeUndefined();
      expect(current().composition).toEqual({
        schema: output,
        question: 'Choose a result',
      });
      await expect(
        t.engine.submitComposition(id, request, draft),
      ).rejects.toMatchObject({ code: 'CONFLICT' });
      await send({
        fields: {
          ...draft.fields,
          photos: { items: [ref(one.run, '/art/2'), ref(two.run, '/art/0')] },
          extra: {
            fields: {
              labels: { items: [ref(check.run), { value: 'Edited' }] },
            },
          },
        },
      });
      const last = t.tasks.runs(id).at(-1)!;
      expect(last.result).toMatchObject({
        body: 'Two',
        cover: { id: one.files![0]!.id },
        photos: [{ id: one.files![2]!.id }, { id: two.files![0]!.id }],
        extra: { labels: ['First report', 'Edited'] },
      });
      expect(last.files!.map((f) => f.pointer)).toEqual([
        '/cover',
        '/photos/0',
        '/photos/1',
      ]);
      const bytes = async (run: RunRecord, i: number) =>
        new Response(
          await t.engine.getTaskFile(id, run.run, run.files![i]!.id).open(),
        ).text();
      expect(await bytes(one, 1)).toBe('b');
      expect(await bytes(last, 2)).toBe('b2');
      expect(t.task(id).status).toBe('finished');
    },
  );
  it('isolates the two actions and never copies unrequested items into a new result', async () => {
    await begin();
    const a = await finish({ art: [await write('one.md', 'Draft')] });
    await finish('First');
    const draft = { fields: { cover: ref(a.run, '/art/0') } };
    await expect(send(draft)).rejects.toMatchObject({ code: 'CONFLICT' });
    await t.engine.submitReview(id, current().run, {
      action: 'repeat',
      input: { data: { count: 0 } },
    });
    await t.engine.idle();
    const b = await finish({ art: [] });
    await finish('Second');
    expect(b.result).toEqual({ art: [] });
    await t.engine.submitReview(id, current().run, { action: 'finish' });
    expect(current().composition?.draft).toBeUndefined();
    await expect(send(draft)).rejects.toMatchObject({ code: 'INVALID' });
    await expect(
      send({
        fields: {
          body: { value: 'New' },
          cover: { value: { id: 'spoof', path: 'one.md' } },
          photos: ref(a.run, '/art'),
        },
      }),
    ).rejects.toMatchObject({ diagnostic: { code: 'INPUT_REFERENCE' } });
    await send({
      fields: {
        body: { value: 'New' },
        ...draft.fields,
        photos: ref(a.run, '/art'),
      },
    });
    expect(
      t.tasks
        .runs(id)
        .at(-1)!
        .files?.map((f) => f.pointer),
    ).toEqual(['/cover', '/photos/0']);
  });
  it('keeps the same pass on retries and isolates a second interval', async () => {
    const def = workflow([
      agentNode('a'),
      reviewNode('x'),
      agentNode('b'),
      reviewNode('y'),
      { ...end, result: 'b' },
    ]);
    def.edges.push(
      { from: 'x', to: 'a', repeat: { session: 'continue' } },
      { from: 'y', to: 'b', repeat: { session: 'new' } },
    );
    await begin(def);
    await finish('A');
    await t.engine.submitReview(id, current().run, {
      action: 'repeat',
      input: { instruction: 'Second' },
    });
    await t.engine.idle();
    await t.engine.interrupt(id);
    await t.engine.rerun(id);
    await t.engine.idle();
    expect(current().round).toEqual({ loop: 'x', number: 2 });
    await finish('A2');
    await t.engine.submitReview(id, current().run, { action: 'finish' });
    await t.engine.idle();
    expect(current().round).toEqual({ loop: 'y', number: 1 });
    expect(t.engine.getRunHistory(current().run).map((r) => r.node)).toEqual([
      'a',
      'x',
      'a',
      'x',
    ]);
    await finish('B');
    await t.engine.submitReview(id, current().run, {
      action: 'repeat',
      input: { instruction: 'Third' },
    });
    await t.engine.idle();
    expect(t.engine.getRunHistory(current().run, 1).map((r) => r.node)).toEqual(
      ['b', 'y'],
    );
    expect(t.adapter.last.sent[0]).not.toContain('Second');
    expect(t.engine.getTask(id).results.a?.result).toBe('A2');
    expect(t.engine.getTask(id).results.x).toBeUndefined();
  });
  it('supports plugin entry and independent normal and historical inputs', async () => {
    const def = workflow([
      pluginNode('render', 'demo/render', {
        inputs: {
          request: '$round.input',
          index: '$round.number',
          history: '$history',
        },
      }),
      reviewNode('inspect'),
      composeNode('compose', text),
      end,
    ]);
    def.edges.push({
      from: 'inspect',
      to: 'render',
      repeat: { session: 'new' },
    });
    const given: unknown[] = [];
    t = await createTestEngine({
      workflows: { w: def },
      validate: validateWorkflow,
      plugins: [
        {
          id: 'demo',
          nodes: {
            render: {
              name: 'Render',
              input: {
                type: 'object',
                properties: {
                  request: {},
                  index: { type: 'integer' },
                  history: { type: 'array' },
                },
              },
              output: text,
              execute: async ({ input }) => {
                given.push(input);
                return 'pass-' + given.length;
              },
            },
          },
        },
      ],
    });
    expect((await t.engine.validateWorkflow(def)).errors).toEqual([]);
    id = (await t.engine.createTask('w', { trigger: 'manual', input: 'First' }))
      .id;
    await t.engine.idle();
    const old = t.tasks.runs(id)[0]!;
    await t.engine.submitReview(id, current().run, {
      action: 'repeat',
      input: { instruction: 'Next' },
    });
    await t.engine.idle();
    expect(given).toMatchObject([
      { request: 'First', index: 1, history: [] },
      {
        request: { instruction: 'Next' },
        index: 2,
        history: [{ node: 'render' }, { node: 'inspect' }],
      },
    ]);
    await t.engine.submitReview(id, current().run, { action: 'finish' });
    await send(ref(old.run));
    expect(t.tasks.runs(id).at(-1)?.result).toBe('pass-1');
  });
});

describe('safe references', () => {
  const item: RunRecord = {
    type: 'agent',
    startedAt: '',
    endedAt: '',
    nodeName: 'N',
    status: 'done',
    node: 'n',
    run: 'mine',
    result: { 'a/b~': [{ value: 0 }, false, null, 'yes'], ref: 'literal' },
  };
  it('uses the entire immutable result as its pointer root', () => {
    expect(assemble([item], ref('mine')).result).toEqual(item.result);
    expect(
      assemble([item], ref('mine', joinPointer('', 'a/b~') + '/0/value'))
        .result,
    ).toBe(0);
    expect(assemble([item], ref('mine', '/a~1b~0/2')).result).toBeNull();
    expect(assemble([item], { value: { ref: 'literal' } }).result).toEqual({
      ref: 'literal',
    });
    expect(atPointer(item.result!, '/a~1b~0/1')).toBe(false);
  });
  it.each([
    'bad',
    '/constructor',
    '/__proto__',
    '/a~1b~0/01',
    '/a~1b~0/length',
    '/a~1b~0/4',
    '/~9',
    '/a~1b~0/-',
  ])('rejects %s', (path) => {
    expect(() => assemble([item], ref('mine', path))).toThrow();
  });
  it('rejects foreign runs, incomplete steps and invalid targets', () => {
    expect(() => assemble([item], ref('other'))).toThrow();
    expect(() =>
      assemble([{ ...item, status: 'cancelled' }], ref('mine')),
    ).toThrow();
  });
});

describe('capture', () => {
  it('pins declared bytes through restart and preserves duplicate file occurrences', async () => {
    await begin();
    const item = await write('notes.md', 'a');
    await t.engine.declareDone(
      current().run,
      JSON.stringify({ art: [item, item] }),
    );
    await write('notes.md', 'b');
    t = await t.restart();
    const first = t.tasks.runs(id)[0]!;
    expect(first.files![0]!.id).not.toEqual(first.files![1]!.id);
    expect(await readdir(join(t.taskDir(id), 'outputs'))).toHaveLength(1);
    expect(
      await new Response(
        await t.engine.getTaskFile(id, first.run, first.files![0]!.id).open(),
      ).text(),
    ).toBe('a');
    expect(t.adapter.runs).toHaveLength(0);
  });
  it('rejects escapes, symlinks, missing and forged file declarations', async () => {
    await begin();
    const dir = t.tasks.workspaceDir(id);
    await write('mine', 'file');
    await symlink(join(dir, 'mine'), join(dir, 'link'));
    for (const data of [
      { path: 'missing' },
      { path: '../mine' },
      { path: join(dir, 'mine') },
      { path: 'link' },
      { path: 'mine', id: 'invented' },
    ])
      await expect(
        t.engine.declareDone(current().run, JSON.stringify({ art: [data] })),
      ).rejects.toMatchObject({ code: 'INVALID' });
  });
});

describe('loop boundaries', () => {
  it.each([
    'nested',
    'overlap',
    'missing exit',
    'automatic',
    'crossing branch',
  ])('rejects %s', (kind) => {
    const def: WorkflowDefinition = workflow([
      agentNode('a'),
      agentNode('b'),
      reviewNode('x'),
      reviewNode('y'),
      end,
    ]);
    const repeat = { session: 'new' as const };
    const extra = { from: 'y', to: kind === 'overlap' ? 'b' : 'a', repeat };
    def.edges.push(extra);
    if (kind === 'nested' || kind === 'overlap')
      def.edges.push({ from: 'x', to: 'b', repeat });
    if (kind === 'automatic') extra.from = 'b';
    if (kind === 'missing exit')
      def.edges = def.edges.filter((e) => e.from !== 'y' || e.repeat);
    if (kind === 'crossing branch') def.edges.push({ from: 'b', to: 'finish' });
    expect(new WorkflowGraph(def).loops.invalid.size).toBeGreaterThan(0);
  });
  it('discards skipped branches from the active path without dropping the journal', () => {
    const round = { loop: 'x', number: 1 };
    const runs = [
      { node: 'seed' },
      { node: 'run', round },
      { node: 'sometimes', round },
      { node: 'x', round, repeat: { instruction: 'Go' } },
      { node: 'run', round: { ...round, number: 2 } },
    ].map((e, i) => ({ ...e, status: 'done', run: String(i) })) as RunRecord[];
    expect(activeRuns(runs).map((r) => r.node)).toEqual(['seed', 'run']);
    expect(runs).toHaveLength(5);
  });
});
