import { expect, it } from 'vitest';
import { createApp } from './app.js';
import { createTestEngine } from '../test-support/test-engine.js';
import { testPlugin } from '../test-support/fakes.js';
import { pluginNode, workflow } from '../test-support/workflows.js';

it('limits writes in the inspection turn and leaves the usual profile and workflow creation routes intact', async ({
  onTestFinished,
}) => {
  const send = pluginNode('post', 'test/send', {
    inputs: { message: 'input' },
  });
  const definition = workflow([send]);
  const t = await createTestEngine({
    plugins: [testPlugin()],
    workflows: { original: definition },
  });
  onTestFinished(() => t.cleanup());
  t.plugins.get('test')!.market = 'official';
  const { engine } = t;
  const file = await engine.shareWorkflow('original');
  const chat = await engine.createChat(
    { agent: 'claude', model: 'sonnet', text: 'Import' },
    [
      {
        name: 'share.json',
        data: new TextEncoder().encode(JSON.stringify(file)),
      },
      { name: 'invalid.json', data: new TextEncoder().encode('{}') },
    ],
  );
  const app = createApp({ engine, port: 4720 });
  const request = (
    path: string,
    body: unknown,
    method: string,
    chatId?: string,
  ) =>
    app.request('/api/' + path, {
      method,
      headers: {
        host: '127.0.0.1:4720',
        'content-type': 'application/json',
        ...(chatId && { 'X-Yes-Chef-Chat': chatId }),
      },
      body: JSON.stringify(body),
    });
  const unsigned = (path: string, body: unknown) =>
    request('workflows/' + path, body, 'POST');
  expect(
    (await unsigned('inspect-attachment', { filename: 'share.json' })).status,
  ).toBe(400);
  const shared = await unsigned('original/share', { description: 'Preview' });
  expect(await shared.json()).toEqual({ ...file, description: 'Preview' });
  const preview = await unsigned('inspect', { share: file, language: 'ko' });
  expect(await preview.json()).toMatchObject({
    definition,
    plugins: [{ id: 'test', status: 'profile' }],
  });
  const sendRequest = (path: string, body: unknown = {}, method = 'POST') =>
    request(path, body, method, chat.id);
  const inspect = (filename = 'share.json') =>
    sendRequest('workflows/inspect-attachment', { filename });
  const save = () => sendRequest('workflows', { definition });
  expect((await inspect('invalid.json')).ok).toBe(false);
  expect((await save()).status).toBe(403);
  expect((await sendRequest('profiles')).status).toBe(403);
  expect((await inspect()).ok).toBe(true);
  expect(engine.chatRestriction(chat.id)).toBe('create-profile');
  expect((await save()).status).toBe(403);
  expect((await sendRequest('workflows/validate', { definition })).ok).toBe(
    true,
  );
  const response = await sendRequest('profiles', {
    name: 'Import bot',
    type: 'bot',
    plugin: 'test',
    values: { server: 'example.org' },
    withoutSecrets: true,
  });
  expect(response.ok).toBe(true);
  const profile = engine.listProfiles()[0]!;
  await engine.updateProfile(profile.id, {
    values: { token: 'token', server: 'example.org' },
  });
  expect((await inspect()).ok).toBe(true);
  expect(engine.chatRestriction(chat.id)).toBe('create-workflow');
  for (const [method, path] of [
    ['POST', 'plugins/change'],
    ['PUT', 'workflows/original'],
    ['DELETE', 'workflows/original'],
    ['PUT', 'workflows/validate'],
    ['DELETE', 'workflows/validate'],
    ['PUT', 'profiles/' + profile.id],
    ['POST', 'workflows/original/tasks'],
    ['POST', 'workflows/original/trigger'],
  ] as const) {
    const denied = await sendRequest(path, {}, method);
    expect(denied.status).toBe(403);
    expect(await denied.json()).toMatchObject({
      error: { reason: 'WORKFLOW_IMPORT_RESTRICTED' },
    });
  }
  // A later invalid attachment must revoke the previous file's permission to save.
  expect((await inspect('invalid.json')).ok).toBe(false);
  expect((await save()).status).toBe(403);
  expect((await sendRequest('profiles')).status).toBe(403);
  expect((await inspect()).ok).toBe(true);
  const result = await sendRequest('workflows', {
    definition: { ...definition, nodes: [{ ...send, profile: profile.id }] },
    strict: true,
  });
  expect(result.ok).toBe(true);
  expect(await engine.listWorkflows()).toHaveLength(2);
  expect(engine.listTasks()).toHaveLength(0);
  expect(engine.chatRestriction('another')).toBeUndefined();
  t.adapter.last.session('session');
  t.adapter.last.tryStop();
  await engine.idle();
  await engine.sendChatMessage(chat.id, { text: 'Separate request' });
  expect(engine.chatRestriction(chat.id)).toBeUndefined();
});
