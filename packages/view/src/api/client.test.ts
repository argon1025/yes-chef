import { pluginIconUrl } from './paths';
import { describe, expect, it, vi } from 'vitest';
import { apiError, json, noContent, stubFetch } from '../test/fetch';
import * as api from './client';
import { ApiRequestError } from './client';

describe('path', () => {
  // The screen's path follows the table defined in `packages/core/src/api-types.ts`
  it.each<[string, () => Promise<unknown>, string, unknown]>([
    ['GET /api/health', () => api.getHealth(), 'GET /api/health', undefined],
    ['GET /api/config', () => api.getConfig(), 'GET /api/config', undefined],
    [
      'PUT /api/config',
      () => api.updateConfig({ language: 'en' }),
      'PUT /api/config',
      { language: 'en' },
    ],
    ['GET /api/agents', () => api.listAgents(), 'GET /api/agents', undefined],
    [
      'GET /api/plugins',
      () => api.listPlugins(),
      'GET /api/plugins',
      undefined,
    ],
    [
      'POST /api/plugins/reload',
      () => api.reloadPlugins(),
      'POST /api/plugins/reload',
      undefined,
    ],
    [
      'GET /api/plugins/folder',
      () => api.getPluginFolder(),
      'GET /api/plugins/folder',
      undefined,
    ],
    [
      'GET /api/profiles',
      () => api.listProfiles(),
      'GET /api/profiles',
      undefined,
    ],
    [
      'POST /api/profiles',
      () =>
        api.createProfile({
          plugin: 'telegram',
          type: 'bot',
          name: 'Personal bot',
          values: { botToken: 'secret' },
        }),
      'POST /api/profiles',
      {
        plugin: 'telegram',
        type: 'bot',
        name: 'Personal bot',
        values: { botToken: 'secret' },
      },
    ],
    [
      'PUT /api/profiles/:id',
      () => api.updateProfile('p-1', { name: 'Team bot', values: {} }),
      'PUT /api/profiles/p-1',
      { name: 'Team bot', values: {} },
    ],
    [
      'GET /api/workflows',
      () => api.listWorkflows(),
      'GET /api/workflows',
      undefined,
    ],
    [
      'POST /api/workflows',
      () => api.createWorkflow({ id: 'w', definition: { name: 'W' } }),
      'POST /api/workflows',
      { id: 'w', definition: { name: 'W' } },
    ],
    [
      'POST /api/workflows/validate',
      () => api.validateWorkflow({ name: 'W' }),
      'POST /api/workflows/validate',
      { definition: { name: 'W' } },
    ],
    [
      'GET /api/workflows/:id',
      () => api.getWorkflow('w'),
      'GET /api/workflows/w',
      undefined,
    ],
    [
      'PUT /api/workflows/:id',
      () => api.updateWorkflow('w', { name: 'W' }),
      'PUT /api/workflows/w',
      { definition: { name: 'W' } },
    ],
    [
      'POST /api/workflows/:id/tasks',
      () => api.createTask('w', { trigger: 't1', input: 'PR 1' }),
      'POST /api/workflows/w/tasks',
      { trigger: 't1', input: 'PR 1' },
    ],
    [
      'GET /api/workflows/:id/triggers/:trigger/list',
      () => api.getList('w', 't4'),
      'GET /api/workflows/w/triggers/t4/list',
      undefined,
    ],
    [
      'POST /api/workflows/:id/triggers/:trigger/list/refresh',
      () => api.refreshList('w', 't4'),
      'POST /api/workflows/w/triggers/t4/list/refresh',
      undefined,
    ],
    ['GET /api/tasks', () => api.listTasks(), 'GET /api/tasks', undefined],
    [
      'GET /api/tasks?workflow=&status=',
      () => api.listTasks({ workflow: 'w', status: 'action-required' }),
      'GET /api/tasks?workflow=w&status=action-required',
      undefined,
    ],
    [
      'GET /api/tasks/:id',
      () => api.getTask('t'),
      'GET /api/tasks/t',
      undefined,
    ],
    [
      'GET /api/tasks/:id/events',
      () => api.getTaskEvents('t'),
      'GET /api/tasks/t/events',
      undefined,
    ],
    [
      'GET /api/tasks/:id/events?after=',
      () => api.getTaskEvents('t', 7),
      'GET /api/tasks/t/events?after=7',
      undefined,
    ],
    [
      'POST /api/tasks/:id/message',
      () => api.sendMessage('t', { run: 'r', text: 'Yes', display: 'OK' }),
      'POST /api/tasks/t/message',
      { run: 'r', text: 'Yes', display: 'OK' },
    ],
    [
      'POST /api/tasks/:id/approval',
      () => api.answerApproval('t', { id: 'a1', allow: true }),
      'POST /api/tasks/t/approval',
      { id: 'a1', allow: true },
    ],
    [
      'POST /api/tasks/:id/proceed',
      () => api.runTaskAction('t', 'proceed', undefined, 'r'),
      'POST /api/tasks/t/proceed',
      { run: 'r' },
    ],
    [
      'POST /api/tasks/:id/rerun',
      () => api.runTaskAction('t', 'rerun'),
      'POST /api/tasks/t/rerun',
      undefined,
    ],
    [
      'POST /api/tasks/:id/close',
      () => api.runTaskAction('t', 'close'),
      'POST /api/tasks/t/close',
      undefined,
    ],
    [
      'POST /api/tasks/:id/resume',
      () => api.runTaskAction('t', 'resume'),
      'POST /api/tasks/t/resume',
      undefined,
    ],
    [
      'POST /api/tasks/:id/interrupt',
      () => api.runTaskAction('t', 'interrupt'),
      'POST /api/tasks/t/interrupt',
      undefined,
    ],
    ['GET /api/chats', () => api.listChats(), 'GET /api/chats', undefined],
    [
      'POST /api/chats',
      () =>
        api.createChat({
          agent: 'claude',
          model: 'opus',
          text: 'Create a PR review workflow',
          workflows: ['pr-review'],
        }),
      'POST /api/chats',
      {
        agent: 'claude',
        model: 'opus',
        text: 'Create a PR review workflow',
        workflows: ['pr-review'],
      },
    ],
    [
      'GET /api/chats/:id',
      () => api.getChat('c-1'),
      'GET /api/chats/c-1',
      undefined,
    ],
    [
      'GET /api/chats/:id/events',
      () => api.getChatEvents('c-1'),
      'GET /api/chats/c-1/events',
      undefined,
    ],
    [
      'GET /api/chats/:id/events?after=',
      () => api.getChatEvents('c-1', 4),
      'GET /api/chats/c-1/events?after=4',
      undefined,
    ],
    [
      'POST /api/chats/:id/message',
      () => api.sendChatMessage('c-1', { text: 'Fix it', permission: '' }),
      'POST /api/chats/c-1/message',
      { text: 'Fix it', permission: '' },
    ],
    [
      'POST /api/chats/:id/approval',
      () => api.answerChatApproval('c-1', { id: 'a1', allow: false }),
      'POST /api/chats/c-1/approval',
      { id: 'a1', allow: false },
    ],
    [
      'POST /api/chats/:id/interrupt',
      () => api.interruptChat('c-1'),
      'POST /api/chats/c-1/interrupt',
      undefined,
    ],
    ['GET /api/update', () => api.getUpdate(), 'GET /api/update', undefined],
    [
      'GET /api/cli-link',
      () => api.getCliLink(),
      'GET /api/cli-link',
      undefined,
    ],
    [
      'POST /api/cli-link',
      () => api.linkCli(),
      'POST /api/cli-link',
      undefined,
    ],
    [
      'GET /api/a2ui/catalog',
      () => api.getA2uiCatalog(),
      'GET /api/a2ui/catalog',
      undefined,
    ],
  ])('%s', async (_route, call, key, body) => {
    const requests = stubFetch({ [key]: { ok: true } });

    await expect(call()).resolves.toEqual({ ok: true });

    expect(requests).toEqual([
      { method: key.split(' ')[0], url: key.split(' ')[1], body },
    ]);
  });

  it('returns 204 with undefined on DELETE /api/workflows/:id', async () => {
    const requests = stubFetch({
      'DELETE /api/workflows/w': new Response(null, { status: 204 }),
    });

    await expect(api.deleteWorkflow('w')).resolves.toBeUndefined();
    expect(requests).toHaveLength(1);
  });

  it('returns 204 with undefined on DELETE /api/profiles/:id', async () => {
    const requests = stubFetch({ 'DELETE /api/profiles/p-1': noContent() });

    await expect(api.deleteProfile('p-1')).resolves.toBeUndefined();
    expect(requests).toEqual([
      { method: 'DELETE', url: '/api/profiles/p-1', body: undefined },
    ]);
  });

  it('returns 204 with undefined on DELETE /api/chats/:id', async () => {
    const requests = stubFetch({ 'DELETE /api/chats/c%2F1': noContent() });

    await expect(api.deleteChat('c/1')).resolves.toBeUndefined();
    expect(requests).toEqual([
      { method: 'DELETE', url: '/api/chats/c%2F1', body: undefined },
    ]);
  });

  it('encodes the ID in the path', async () => {
    const requests = stubFetch({
      'GET /api/workflows/a%2Fb/triggers/t%20x/list': {},
    });

    await api.getList('a/b', 't x');

    expect(requests[0]?.url).toBe('/api/workflows/a%2Fb/triggers/t%20x/list');
  });

  it('only requests with body get JSON header added', async () => {
    stubFetch({ 'PUT /api/config': {}, 'POST /api/tasks/t/rerun': {} });

    await api.updateConfig({ a2ui: false });
    await api.runTaskAction('t', 'rerun');

    const calls = vi.mocked(fetch).mock.calls;
    expect(calls[0]?.[1]?.headers).toEqual({
      'Content-Type': 'application/json',
    });
    expect(calls[1]?.[1]?.headers).toBeUndefined();
  });
});

describe('pluginIconUrl', () => {
  // Icons are directly read via `<img>`, so no request is made—only the URL is
  // generated
  it('creates icon URL for a plugin', () => {
    expect(pluginIconUrl('telegram')).toBe('/api/plugins/telegram/icon');
  });

  it('node or data source icon is selected via query', () => {
    expect(pluginIconUrl('telegram', { node: 'send-message' })).toBe(
      '/api/plugins/telegram/icon?node=send-message',
    );
    expect(pluginIconUrl('telegram', { source: 'new-messages' })).toBe(
      '/api/plugins/telegram/icon?source=new-messages',
    );
  });

  it('encodes the name in path and query', () => {
    expect(pluginIconUrl('a/b', { node: 'x&y' })).toBe(
      '/api/plugins/a%2Fb/icon?node=x%26y',
    );
  });
});

describe('error', () => {
  it('returns ApiError with code, reason, message, and status', async () => {
    const issues = [
      { code: 'cycle', message: 'Workflows cannot contain cycles.' },
    ];
    stubFetch({
      'PUT /api/workflows/w': json(
        {
          error: {
            code: 'INVALID',
            reason: 'TEST_ERROR',
            message: 'Invalid definition.',
            issues,
          },
        },
        422,
      ),
    });

    const error = await api.updateWorkflow('w', {}).catch((caught) => caught);

    expect(error).toBeInstanceOf(ApiRequestError);
    expect(error).toMatchObject({
      code: 'INVALID',
      message: 'Invalid definition.',
      issues,
      status: 422,
    });
  });

  it('keeps profile value invalid if profile value does not match schema', async () => {
    // Plugin setting profile's 422 sends only custom data, without issues, differing from workflow definition
    stubFetch({
      'POST /api/profiles': apiError('INVALID', 'botToken: required', 422),
    });

    const error = await api
      .createProfile({ plugin: 'telegram', type: 'bot', name: 'x', values: {} })
      .catch((caught) => caught);

    expect(error).toMatchObject({
      code: 'INVALID',
      message: 'botToken: required',
      status: 422,
      issues: [],
    });
  });

  it('returns empty array if no issues', async () => {
    stubFetch();

    const error = await api.getWorkflow('none').catch((caught) => caught);

    expect(error).toMatchObject({ code: 'NOT_FOUND', status: 404, issues: [] });
  });

  it('keeps UNAVAILABLE if connection fails', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(() => Promise.reject(new TypeError('Failed to fetch'))),
    );

    const error = await api.getConfig().catch((caught) => caught);

    expect(error).toBeInstanceOf(ApiRequestError);
    expect(error).toMatchObject({ code: 'UNAVAILABLE', status: 0, issues: [] });
  });

  it.each([502, 503, 504])(
    'keeps UNAVAILABLE if body is missing in %i',
    async (status) => {
      // The development server's proxy returns an empty 502 if it cannot reach the workflow engine
      stubFetch({ 'GET /api/config': new Response('', { status }) });

      const error = await api.getConfig().catch((caught) => caught);

      expect(error).toMatchObject({ code: 'UNAVAILABLE', status });
    },
  );

  it('keeps INTERNAL if error shape is not ApiError', async () => {
    stubFetch({
      'GET /api/config': new Response('<html>', { status: 500 }),
    });

    const error = await api.getConfig().catch((caught) => caught);

    expect(error).toMatchObject({ code: 'INTERNAL', status: 500 });
  });

  it('keeps INTERNAL if successful response cannot be read as JSON', async () => {
    stubFetch({ 'GET /api/config': new Response('not json', { status: 200 }) });

    const error = await api.getConfig().catch((caught) => caught);

    expect(error).toMatchObject({ code: 'INTERNAL', status: 200 });
  });
});
