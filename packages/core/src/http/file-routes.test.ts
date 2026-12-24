import { test, expect } from 'vitest';
import { writeFile, unlink } from 'node:fs/promises';
import { join } from 'node:path';
import { fileSchema } from '@yes-chef/workflow';
import { createApp } from './app.js';
import { createTestEngine } from '../test-support/test-engine.js';
import { agentNode, workflow } from '../test-support/workflows.js';

test('streams workspace files by path, serves byte ranges and rejects unrelated paths', async ({
  onTestFinished,
}) => {
  const t = await createTestEngine({
    workflows: {
      w: workflow([
        agentNode('make', {
          output: {
            type: 'object',
            properties: { assets: { type: 'array', items: fileSchema() } },
          },
        }),
      ]),
    },
  });
  onTestFinished(() => t.cleanup());
  const { id } = await t.engine.createTask('w', {
    trigger: 'manual',
    input: 'A short clip',
  });
  await t.engine.idle();
  const r = t.adapter.last.runId;
  await writeFile(join(t.tasks.workspaceDir(id), 'clip.mp4'), '0123456789');
  const source = 'export const example = "<em>hello</em>";';
  await writeFile(join(t.tasks.workspaceDir(id), 'example.ts'), source);
  await t.engine.declareDone(
    r,
    JSON.stringify({
      assets: [{ path: 'clip.mp4', name: 'Clip' }, { path: 'example.ts' }],
    }),
  );
  t.adapter.last.tryStop();
  await t.engine.idle();
  const app = createApp({ engine: t.engine, port: 4000 });
  const [clip, codeFile] = t.tasks.runs(id)[0]!.files!;
  const path = '/api/tasks/' + id + '/workspace/file?path=' + clip!.path;
  const get = (url: string, range?: string) =>
    app.request(url, {
      headers: { host: '127.0.0.1:4000', ...(range && { range }) },
    });
  const code = await get(path.replace(clip!.path, codeFile!.path));
  expect(code.headers.get('content-type')).toBe('text/plain');
  expect(await code.text()).toBe(source);
  const res = await get(path, 'bytes=2-4');
  expect(res.status).toBe(206);
  expect(res.headers.get('content-range')).toBe('bytes 2-4/10');
  expect(await res.text()).toBe('234');
  expect(await (await get(path, 'bytes=-2')).text()).toBe('89');
  expect((await get(path, 'bytes=10-')).status).toBe(416);
  expect((await get(path.replace(id, 'other'))).status).toBe(404);
  expect((await get(path + '1')).status).toBe(404);
  const download = await get(path + '&download=1');
  expect(download.headers.get('content-disposition')).toMatch(/^attachment/);
  expect(await download.text()).toBe('0123456789');

  expect(res.headers.get('content-type')).toBe('video/mp4');
  expect(res.headers.get('x-content-type-options')).toBe('nosniff');
  expect((await get(path, 'bytes=4-3')).status).toBe(416);
  expect((await get(path, 'bytes=-0')).status).toBe(416);
  expect(await (await get(path, 'bytes=8-9999')).text()).toBe('89');
  expect((await get(path.replace(r, 'another'))).status).toBe(404);
  expect((await get(path.replace(clip!.path, ''))).status).toBe(404);
  await unlink(join(t.tasks.workspaceDir(id), clip!.path));
  expect((await get(path)).status).toBe(404);
});

test('checks request targets and exposes prior rounds to an active agent', async ({
  onTestFinished,
}) => {
  const def = workflow(
    [
      agentNode('make', {
        output: {
          type: 'object',
          properties: { assets: { type: 'array', items: fileSchema() } },
        },
      }),
      {
        id: 'inspect',
        type: 'review',
        name: 'Inspect',
        question: 'Another pass?',
      },
      {
        id: 'end',
        type: 'end',
        name: 'End',
        outcome: 'done',
        result: 'make',
      },
    ],
    {
      edges: [
        { from: 'make', to: 'inspect' },
        { from: 'inspect', to: 'make', repeat: { session: 'new' } },
        { from: 'inspect', to: 'end' },
      ],
    },
  );
  const t = await createTestEngine({ workflows: { w: def } });
  onTestFinished(() => t.cleanup());
  const app = createApp({ engine: t.engine, port: 4000 });
  const headers = {
    host: '127.0.0.1:4000',
    'content-type': 'application/json',
  };
  const { id } = await t.engine.createTask('w', { trigger: 'manual' });
  await t.engine.idle();
  const original = t.adapter.last.runId;
  const lookup = (run: string) =>
    app.request('/api/runs/' + run + '/history', { headers });
  expect(await (await lookup(original)).json()).toEqual([]);
  const assets = [
    'clip.mp4',
    'board.png',
    'sample.pdf',
    'script.ts',
    'daily.csv',
    'sample.wav',
  ].map((path) => ({ path }));
  for (const { path } of assets)
    await writeFile(join(t.tasks.workspaceDir(id), path), 'Sample data');
  await t.engine.declareDone(original, JSON.stringify({ assets }));
  t.adapter.last.tryStop();
  await t.engine.idle();
  const run = t.task(id).current!.run;
  const current = t.tasks.runs(id)[0]!;
  const post = (data: object) =>
    app.request('/api/tasks/' + id + '/review', {
      method: 'POST',
      headers,
      body: JSON.stringify({ run, ...data }),
    });
  const locations = [
    { kind: 'time', startMs: 500, endMs: 1500 },
    { kind: 'area', x: 0.1, y: 0.2, width: 0.3, height: 0.55 },
    { kind: 'page', page: 2 },
    {
      kind: 'text',
      start: 0,
      end: 6,
      quote: 'Sample',
    },
    { kind: 'cell', row: 2, column: 3 },
    { kind: 'time', startMs: 0 },
  ];
  const targets = current.files!.map((file, i) => ({
    ref: { runID: current.run, path: file.pointer },
    message: 'Edit this',
    location: locations[i],
  }));
  // The same image can have a region and multiple point comments, including on the boundary.
  const pins = [0, 1].map((x) => ({
    ref: targets[1]!.ref,
    message: 'Pin ' + x,
    location: { kind: 'point', x, y: 0.5 },
  }));
  const repeat = {
    action: 'repeat',
    input: { targets: [...targets, ...pins] },
  };
  for (const [i, location] of [
    [0, { kind: 'time', startMs: -1 }],
    [1, { ...locations[1], x: 0.99 }],
    [1, { kind: 'point', x: -0.01, y: 0.4 }],
    [1, { kind: 'point', x: 0.8, y: 1.01 }],
    [2, { kind: 'page', page: 0 }],
    [3, { kind: 'text', start: 0, end: 2 }],
    [4, { kind: 'cell', row: 1, column: 0 }],
  ] as const)
    expect(
      (
        await post({
          action: 'repeat',
          input: { targets: [{ ...targets[i], location }] },
        })
      ).status,
    ).toBe(400);
  expect(
    (await post({ ...repeat, draft: { ref: { runID: 'foreign', path: '' } } }))
      .status,
  ).toBe(400);
  expect(
    (
      await post({
        action: 'repeat',
        input: {
          targets: [
            { ...targets[0], location: { kind: 'time', startMs: 2, endMs: 1 } },
          ],
        },
      })
    ).status,
  ).toBe(422);
  expect(
    (await post({ action: 'finish', input: { instruction: 'Unsaved' } }))
      .status,
  ).toBe(400);
  for (const input of [
    { data: { count: 1 } },
    { instruction: 'Revise', data: 0 },
  ]) {
    expect((await post({ action: 'repeat', input })).status).toBe(400);
  }
  expect(
    (await post({ action: 'repeat', input: { instruction: '   ' } })).status,
  ).toBe(422);
  expect(
    (
      await post({
        action: 'repeat',
        input: {
          targets: [
            {
              ...targets[3],
              location: { kind: 'text', start: 0, end: 6, quote: 'forged' },
            },
          ],
        },
      })
    ).status,
  ).toBe(422);
  expect(
    (
      await post({
        action: 'repeat',
        input: { targets: [{ ...pins[0], ref: targets[0]!.ref }] },
      })
    ).status,
  ).toBe(422);
  expect((await post({ ...repeat, run: 'stale' })).status).toBe(409);
  expect((await post(repeat)).status).toBe(200);
  await t.engine.idle();
  expect((await post(repeat)).status).toBe(409);
  expect((await lookup(original)).status).toBe(404);
  expect(await (await lookup(t.adapter.last.runId)).json()).toMatchObject([
    { node: 'make', result: current.result },
    { node: 'inspect', input: repeat.input },
  ]);
});

test('keeps review decisions and composed values separate across HTTP requests', async ({
  onTestFinished,
}) => {
  const def = workflow([
    agentNode('make', { output: { type: 'array', items: { type: 'string' } } }),
    { id: 'inspect', type: 'review', name: 'Inspect', question: 'Repeat?' },
    {
      id: 'pick',
      type: 'compose',
      name: 'Pick',
      question: 'Choose one',
      output: { type: 'string', minLength: 1 },
    },
    { id: 'end', type: 'end', name: 'Finish', outcome: 'done', result: 'pick' },
  ]);
  def.edges.push({ from: 'inspect', to: 'make', repeat: { session: 'new' } });
  const t = await createTestEngine({ workflows: { w: def } });
  onTestFinished(() => t.cleanup());
  const app = createApp({ engine: t.engine, port: 4000 });
  const headers = {
    host: '127.0.0.1:4000',
    'content-type': 'application/json',
  };
  const { id } = await t.engine.createTask('w', { trigger: 'manual' });
  await t.engine.idle();
  const submit = (path: string, body: object) =>
    app.request('/api/tasks/' + id + '/' + path, {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
    });
  async function finishRound(values: string[]) {
    const r = t.adapter.last;
    await t.engine.declareDone(r.runId, JSON.stringify(values));
    r.tryStop();
    await t.engine.idle();
    return t.task(id).current!.run;
  }
  const runID = t.adapter.last.runId;
  const first = await finishRound(['A', 'B']);
  const ref = { runID, path: '/1' };
  expect((await submit('compose', { run: first, draft: { ref } })).status).toBe(
    409,
  );
  expect(
    (
      await submit('review', {
        run: first,
        action: 'repeat',
        input: { instruction: 'More' },
      })
    ).status,
  ).toBe(200);
  await t.engine.idle();
  const path = '/api/runs/' + t.adapter.last.runId;
  const get = (suffix: string) => app.request(path + suffix, { headers });
  expect((await get('/results/make')).status).toBe(404);
  expect((await get('/rounds/0')).status).toBe(400);
  expect((await get('/rounds/2')).status).toBe(404);
  expect(await (await get('/rounds/1')).json()).toMatchObject([
    { node: 'make', runID, result: ['A', 'B'] },
    { node: 'inspect', input: { instruction: 'More' } },
  ]);
  const second = await finishRound(['C']);
  expect(
    (
      await submit('review', {
        run: second,
        action: 'repeat',
        input: { targets: [{ ref, message: 'Wrong pass' }] },
      })
    ).status,
  ).toBe(422);
  expect(
    (await submit('review', { run: second, action: 'finish' })).status,
  ).toBe(200);
  const run = t.task(id).current!.run;
  expect((await submit('review', { run, action: 'finish' })).status).toBe(409);
  expect(
    (await submit('compose', { run, draft: { ref, value: 'Extra' } })).status,
  ).toBe(400);
  expect((await submit('compose', { run, draft: { value: 42 } })).status).toBe(
    422,
  );
  const payload = { run, draft: { ref } };
  const responses = await Promise.all([
    submit('compose', payload),
    submit('compose', payload),
  ]);
  expect(responses.map((r) => r.status).sort()).toEqual([200, 409]);
  const { results, runs } = t.engine.getTask(id);
  expect(results.inspect).toBeUndefined();
  expect(results.make?.result).toEqual(['C']);
  expect(results.end?.result).toBe('B');
  expect(runs.filter((r) => r.node === 'pick')).toHaveLength(1);
});
