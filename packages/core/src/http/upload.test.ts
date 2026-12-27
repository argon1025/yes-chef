import { existsSync } from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { MAX_ATTACHMENT_BYTES } from '@yes-chef/workflow';
import { afterEach, beforeEach, expect, it } from 'vitest';
import {
  createTestEngine,
  type TestEngine,
} from '../test-support/test-engine.js';
import { agentNode, workflow } from '../test-support/workflows.js';
import { createApp } from './app.js';

let t: TestEngine;
let app: ReturnType<typeof createApp>;
beforeEach(async () => {
  t = await createTestEngine({
    workflows: { w: workflow([agentNode('make')]) },
  });
  app = createApp({ engine: t.engine, port: 4000 });
});
afterEach(() => t.cleanup());

const headers = { host: '127.0.0.1:4000' };
async function post(path: string, body: unknown, ...files: File[]) {
  const form = new FormData();
  if (body !== undefined) form.set('body', JSON.stringify(body));
  for (const file of files) form.append('files', file);
  const response = await app.request(path, {
    method: 'POST',
    headers,
    body: form,
  });
  await t.engine.idle();
  return {
    status: response.status,
    json: (await response.json()) as Record<string, unknown>,
  };
}
const image = (name = '한글 이미지.png') =>
  new File(['pixels'], name, { type: 'image/png' });

it('returns metadata for a chat file preview without downloading the generated file', async () => {
  const chat = await post('/api/chats', {
    agent: 'claude',
    model: 'sonnet',
    text: 'Draft',
  });
  const id = chat.json.id as string;
  const filename = '개선된 지원서.md';
  await writeFile(join(t.chats.workspaceDir(id), filename), 'draft');
  const path =
    '/api/chats/' + id + '/workspace/file?path=' + encodeURIComponent(filename);
  const response = await app.request(path, { method: 'HEAD', headers });
  expect(response.status).toBe(200);
  expect(response.headers.get('content-type')).toBe('text/markdown');
  expect(response.headers.get('content-length')).toBe('5');
  expect(await response.text()).toBe('');
  expect(await (await app.request(path, { headers })).text()).toBe('draft');
});

it('accepts a message and its files in one request on every endpoint that takes them', async () => {
  const chat = await post(
    '/api/chats',
    { agent: 'claude', model: 'sonnet', text: 'Look' },
    image(),
  );
  expect(chat.status).toBe(200);
  const chatDir = t.chats.workspaceDir(chat.json.id as string);
  expect(
    await readFile(join(chatDir, 'attachments/한글 이미지.png'), 'utf8'),
  ).toBe('pixels');
  await post(
    `/api/chats/${chat.json.id as string}/message`,
    { text: 'Next' },
    image('next.png'),
  );
  expect(t.adapter.last.sent.at(-1)).toContain(
    join(chatDir, 'attachments/next.png'),
  );

  const task = await post(
    '/api/workflows/w/tasks',
    { trigger: 'manual', input: 'Go' },
    image('brief.png'),
  );
  expect(task.json.attachments).toEqual([
    expect.objectContaining({ path: 'attachments/brief.png' }),
  ]);
  const id = task.json.id as string;
  const run = t.task(id).current!.run;
  expect(
    (
      await post(
        `/api/tasks/${id}/message`,
        { run, text: 'Also' },
        image('more.png'),
      )
    ).status,
  ).toBe(200);
  expect(t.adapter.last.sent.at(-1)).toContain(
    join(t.tasks.workspaceDir(id), 'attachments/more.png'),
  );

  for (const [owner, name] of [
    ['chats/' + (chat.json.id as string), 'next.png'],
    ['tasks/' + id, 'more.png'],
  ]) {
    const response = await app.request(
      `/api/${owner}/workspace/file?path=attachments/${name}`,
      { headers },
    );
    expect(response.headers.get('content-type')).toBe('image/png');
    expect(await response.text()).toBe('pixels');
  }
});

it('still requires text and a valid body when files are attached', async () => {
  const empty = await post(
    '/api/chats',
    { agent: 'claude', model: 'sonnet', text: ' ' },
    image(),
  );
  expect(empty.status).toBeGreaterThanOrEqual(400);
  expect((await post('/api/chats', undefined, image())).status).toBe(400);
  expect(t.engine.listChats()).toEqual([]);
});

it('allows 50 MB per request and stores nothing beyond it', async () => {
  expect(MAX_ATTACHMENT_BYTES).toBe(50 * 1024 * 1024);
  const half = new File([new Uint8Array(MAX_ATTACHMENT_BYTES / 2)], 'half.bin');
  const over = [half, half, image()];
  const rejected = await post(
    '/api/workflows/w/tasks',
    { trigger: 'manual', input: 'Go' },
    ...over,
  );
  expect(rejected).toMatchObject({
    status: 422,
    json: { error: { reason: 'ATTACHMENTS_TOO_LARGE' } },
  });
  expect(existsSync(join(t.paths.workflows, 'w', 'tasks'))).toBe(false);
  // A much larger body is refused before the form is read.
  const huge = await post(
    '/api/workflows/w/tasks',
    { trigger: 'manual', input: 'Go' },
    ...over,
    half,
  );
  expect(huge).toMatchObject({
    status: 422,
    json: { error: { reason: 'ATTACHMENTS_TOO_LARGE' } },
  });
  expect(
    (
      await post(
        '/api/workflows/w/tasks',
        { trigger: 'manual', input: 'Go' },
        half,
        half,
      )
    ).status,
  ).toBe(200);
}, 30_000);
