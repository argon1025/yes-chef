import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import type {
  AppConfig,
  ChatEvent,
  ChatRecord,
  ListState,
  PluginInfo,
  ProfileInfo,
  TaskDetail,
  TaskEvent,
  TaskRecord,
  WorkflowDetail,
  WorkflowSummary,
} from '../api-types.js';
import { CoreError, type EngineApi } from '../engine/types.js';
import { createApp } from './app.js';

type SystemApi = EngineApi['system'];
const PORT = 4720;
const LOCAL = { host: `127.0.0.1:${PORT}` };

/**
 * Only the passed-in items are present—fake. If a method not passed is called, an error is thrown. thus, if a
 * route calls the wrong method, it results in a 500 error.
 */
function fake<T extends object>(name: string, methods: Partial<T>): T {
  return new Proxy(methods as T, {
    get(target, key) {
      if (key in target) return Reflect.get(target, key);
      return () => {
        throw new Error(`Mock ${name} has no ${String(key)}.`);
      };
    },
  });
}

function setup(
  engine: Partial<EngineApi> = {},
  options: {
    system?: Partial<SystemApi>;
    dev?: boolean;
    viewDir?: string;
    ready?: Promise<void>;
  } = {},
) {
  const app = createApp({
    engine: fake<EngineApi>('engine', {
      chatRestriction: () => undefined,
      ...engine,
      system: fake<SystemApi>('system', {
        version: '0.1.0',
        ...options.system,
      }),
    }),
    port: PORT,
    dev: options.dev,
    viewDir: options.viewDir,
    ready: options.ready,
  });
  const send = (method: string, path: string, body?: unknown) =>
    app.request(path, {
      method,
      headers: { ...LOCAL, 'content-type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  return {
    app,
    send,
    get: (path: string) => send('GET', path),
    post: (path: string, body?: unknown) => send('POST', path, body),
    put: (path: string, body?: unknown) => send('PUT', path, body),
  };
}

const TASK: TaskRecord = {
  id: 't1',
  workflow: 'pr-review',
  title: 'PR 123',
  trigger: { id: 'manual', on: 'manual' },
  input: 'PR 123',
  status: 'running',
  current: null,
  createdAt: '2026-12-11T00:00:00.000Z',
  updatedAt: '2026-12-11T00:00:00.000Z',
};

const TASK_DETAIL: TaskDetail = {
  task: TASK,
  results: { n1: { name: 'Review', result: { summary: 'Good' } } },
  runs: [],
};

const WORKFLOW: WorkflowDetail = {
  id: 'pr-review',
  definition: {
    version: 1,
    ui: { icon: { name: 'workflow', color: 'grey' } },
    name: 'PR review',
    triggers: [{ id: 'manual', on: 'manual' }],
    start: 'n1',
    nodes: [
      {
        id: 'n1',
        type: 'agent',
        name: 'Review',
        agent: 'claude',
        model: 'sonnet',
        prompt: 'Review this',
      },
    ],
    edges: [],
  },
  errors: [],
  warnings: [],
};

afterEach(() => {
  vi.restoreAllMocks();
});

describe('accesses', () => {
  it('rejects requests from other sites with 403 FORBIDDEN_ORIGIN', async () => {
    const { app } = setup();

    const response = await app.request('/api/health', {
      headers: { ...LOCAL, origin: 'https://evil.example.com' },
    });

    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({
      error: { code: 'FORBIDDEN_ORIGIN' },
    });
  });

  it('rejects when host is on different port, accepts when in development mode', async () => {
    const request = { headers: { host: 'localhost:5173' } };

    const strict = await setup().app.request('/api/health', request);
    const dev = await setup({}, { dev: true }).app.request(
      '/api/health',
      request,
    );

    expect(strict.status).toBe(403);
    expect(dev.status).toBe(200);
  });
});

describe('GET /api/health', () => {
  it('returns app name and version, current API port', async () => {
    const { get } = setup({}, { system: { version: '1.2.3' } });

    const response = await get('/api/health');

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      ok: true,
      name: 'yes-chef',
      port: PORT,
      version: '1.2.3',
    });
  });
});

describe('Startup', () => {
  it('waits for workflow engine to be ready before responding to API request', async () => {
    const { promise: ready, resolve } = Promise.withResolvers<void>();
    const { get } = setup({}, { ready });

    let answered = false;
    const pending = Promise.resolve(get('/api/health')).then((response) => {
      answered = true;
      return response;
    });
    await new Promise((done) => setImmediate(done));
    expect(answered).toBe(false);

    resolve();
    expect((await pending).status).toBe(200);
  });

  it('returns 500 if workflow engine fails to start', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
    const ready = Promise.reject(new Error('Could not read the task'));
    ready.catch(() => undefined);
    const { get } = setup({}, { ready });

    const response = await get('/api/health');

    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({
      error: {
        code: 'INTERNAL',
        reason: 'INTERNAL_ERROR',
        message: 'Could not read the task',
      },
    });
    logged.mockRestore();
  });
});

describe('Error responses', () => {
  it.each([
    ['NOT_FOUND', 404],
    ['INVALID', 422],
    ['CONFLICT', 409],
    ['FORBIDDEN', 403],
    ['FAILED', 500],
  ] as const)(
    'returns %i if workflow engine rejects with %s',
    async (code, status) => {
      const { get } = setup({
        getTask: () => {
          throw new CoreError(code, {
            code: 'REJECTED',
            message: 'Reason for rejection',
          });
        },
      });

      const response = await get('/api/tasks/t1');

      expect(response.status).toBe(status);
      expect(await response.json()).toEqual({
        error: { code, reason: 'REJECTED', message: 'Reason for rejection' },
      });
    },
  );

  it('returns issues directly as provided by workflow engine', async () => {
    const issues = [
      { code: 'unknown-node', message: 'Missing node.', node: 'n9' },
    ];
    const { put } = setup({
      updateWorkflow: () =>
        Promise.reject(
          new CoreError(
            'INVALID',
            { code: 'REJECTED', message: 'Invalid definition.' },
            issues,
          ),
        ),
    });

    const response = await put('/api/workflows/pr-review', { definition: {} });

    expect(response.status).toBe(422);
    expect(await response.json()).toEqual({
      error: {
        code: 'INVALID',
        reason: 'REJECTED',
        message: 'Invalid definition.',
        issues,
      },
    });
  });

  it('returns 500 INTERNAL for other errors and logs to console', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
    const failure = new Error('Disk full.');
    const { get } = setup({
      listWorkflows: () => Promise.reject(failure),
    });

    const response = await get('/api/workflows');

    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({
      error: {
        code: 'INTERNAL',
        reason: 'INTERNAL_ERROR',
        message: 'Disk full.',
      },
    });
    expect(logged).toHaveBeenCalledWith(failure);
  });

  it.each(['/api/nowhere', '/api/tasks/t1/nowhere', '/api'])(
    'returns 404 NOT_FOUND for missing path %s',
    async (path) => {
      const { get } = setup();

      const response = await get(path);

      expect(response.status).toBe(404);
      expect(await response.json()).toMatchObject({
        error: { code: 'NOT_FOUND' },
      });
    },
  );

  it('returns 404 NOT_FOUND if path exists but method differs', async () => {
    const { send } = setup();

    const response = await send('DELETE', '/api/health');

    expect(response.status).toBe(404);
    expect(await response.json()).toMatchObject({
      error: { code: 'NOT_FOUND' },
    });
  });

  it('keeps 404 NOT_FOUND for paths outside UI directory', async () => {
    const { get } = setup();

    expect((await get('/')).status).toBe(404);
    expect((await get('/assets/app.js')).status).toBe(404);
  });
});

describe('Request bodies', () => {
  it('returns 400 INVALID for non-JSON body', async () => {
    const { app } = setup();

    const response = await app.request('/api/tasks/t1/message', {
      method: 'POST',
      headers: { ...LOCAL, 'content-type': 'application/json' },
      body: '{ "text": ',
    });

    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({
      error: {
        code: 'INVALID',
        reason: 'BAD_REQUEST',
        message: expect.any(String),
      },
    });
  });

  it.each([[[1, 2]], ['text'], [null]])(
    'returns 400 INVALID for non-object JSON body %j',
    async (body) => {
      const { put } = setup();

      const response = await put('/api/config', body);

      expect(response.status).toBe(400);
      expect(await response.json()).toMatchObject({
        error: { code: 'INVALID' },
      });
    },
  );

  it('requires an execution id before proceeding', async () => {
    const proceed = vi.fn(() => Promise.resolve(TASK));
    const { app } = setup({ proceed });

    const response = await app.request('/api/tasks/t1/proceed', {
      method: 'POST',
      headers: LOCAL,
    });

    expect(response.status).toBe(400);
    expect(proceed).not.toHaveBeenCalled();
  });
});

describe('Configuration and listings', () => {
  const CONFIG: AppConfig = {
    port: PORT,
    language: 'ko',
    theme: 'dark',
    workflowGroups: [],
    workflowOrder: [],
    maxConcurrentAgents: 3,
  };

  it('returns config on GET /api/config', async () => {
    const { get } = setup({ getConfig: () => CONFIG });

    const response = await get('/api/config');

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual(CONFIG);
  });

  it('returns updated config on PUT /api/config with only provided fields', async () => {
    const updateConfig = vi.fn(() =>
      Promise.resolve({ ...CONFIG, language: 'en' as const }),
    );
    const { put } = setup({ updateConfig });

    const response = await put('/api/config', { language: 'en' });

    expect(updateConfig).toHaveBeenCalledWith({ language: 'en' });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ...CONFIG, language: 'en' });
  });

  it('returns agent list on GET /api/agents', async () => {
    const agents = [
      {
        id: 'claude',
        name: 'Claude',
        status: 'available' as const,
        supports: { compact: true, stopHook: true },
        models: [{ id: 'opus', label: 'Opus', default: true }],
        permissionModes: [{ id: 'default', label: 'Default' }],
      },
    ];
    const { get } = setup({ listAgents: () => Promise.resolve(agents) });

    const response = await get('/api/agents');

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual(agents);
  });

  it('queries a single agent without loading the model list', async () => {
    const usage = {
      windows: [{ minutes: 300, usedPercent: 0, resetsAt: null }],
    };
    const getAgentUsage = vi.fn(async () => usage);
    const { get } = setup({ getAgentUsage });
    const response = await get('/api/agents/claude/usage');
    expect(getAgentUsage).toHaveBeenCalledWith('claude');
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual(usage);
  });
});

describe('plugin', () => {
  const PLUGINS: PluginInfo[] = [
    {
      id: 'chef-core',
      name: '셰프의 도구',
      builtin: true,
      icon: true,
      profiles: [],
      nodes: [
        {
          use: 'chef-core/notify',
          name: 'notify',
          title: 'Notify',
          icon: false,
          input: { type: 'object' },
        },
      ],
      sources: [],
    },
  ];

  it('GET /api/plugins returns list of loaded plugins', async () => {
    const { get } = setup({ listPlugins: () => PLUGINS });

    const response = await get('/api/plugins');

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual(PLUGINS);
  });

  it('POST /api/plugins/reload reloads plugin folder and returns list', async () => {
    const reloadPlugins = vi.fn(() => Promise.resolve(PLUGINS));
    const { post } = setup({ reloadPlugins });

    const response = await post('/api/plugins/reload');

    expect(reloadPlugins).toHaveBeenCalledOnce();
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual(PLUGINS);
  });

  it("GET /api/plugins/folder returns user's plugin folder path", async () => {
    const { get } = setup({
      getPluginFolder: () => ({ path: '/data/plugins' }),
    });

    const response = await get('/api/plugins/folder');

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ path: '/data/plugins' });
  });

  it('GET /api/plugins/:id/icon returns icon file with script block header', async () => {
    const getPluginIcon = vi
      .fn<EngineApi['getPluginIcon']>()
      .mockResolvedValue({
        type: 'image/svg+xml',
        bytes: new TextEncoder().encode(
          '<svg xmlns="http://www.w3.org/2000/svg"/>',
        ),
      });
    const { get } = setup({ getPluginIcon });

    const response = await get('/api/plugins/chef-core/icon');

    expect(getPluginIcon).toHaveBeenCalledWith('chef-core', undefined);
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toBe('image/svg+xml');
    expect(response.headers.get('x-content-type-options')).toBe('nosniff');
    expect(response.headers.get('content-security-policy')).toBe(
      "default-src 'none'; style-src 'unsafe-inline'; sandbox",
    );
    expect(await response.text()).toBe(
      '<svg xmlns="http://www.w3.org/2000/svg"/>',
    );
  });

  it.each([
    ['?node=send', { kind: 'node', name: 'send' }],
    ['?source=issues', { kind: 'source', name: 'issues' }],
  ])(
    'GET /api/plugins/:id/icon%s returns the node or data source icon',
    async (query, part) => {
      const getPluginIcon = vi
        .fn<EngineApi['getPluginIcon']>()
        .mockResolvedValue({
          type: 'image/png',
          bytes: new Uint8Array([0x89, 0x50, 0x4e, 0x47]),
        });
      const { get } = setup({ getPluginIcon });

      const response = await get(`/api/plugins/test/icon${query}`);

      expect(getPluginIcon).toHaveBeenCalledWith('test', part);
      expect(response.status).toBe(200);
      expect(response.headers.get('content-type')).toBe('image/png');
      expect(new Uint8Array(await response.arrayBuffer())).toEqual(
        new Uint8Array([0x89, 0x50, 0x4e, 0x47]),
      );
    },
  );

  it('returns 404 NOT_FOUND if icon not found', async () => {
    const { get } = setup({ getPluginIcon: async () => null });
    const response = await get('/api/plugins/chef-core/icon');

    expect(response.status).toBe(404);
    expect(await response.json()).toMatchObject({
      error: { code: 'NOT_FOUND' },
    });
  });

  it('returns 400 if both node and data source are selected', async () => {
    const { get } = setup();

    const response = await get('/api/plugins/chef-core/icon?node=a&source=b');

    expect(response.status).toBe(400);
  });
});

describe('Plugin profiles', () => {
  const PROFILE: ProfileInfo = {
    id: 'profile_1',
    plugin: 'telegram',
    type: 'bot',
    name: 'Team bot',
    values: { chat: '42' },
    secrets: ['token'],
    createdAt: '2026-12-11T00:00:00.000Z',
    updatedAt: '2026-12-11T00:00:00.000Z',
  };

  it('GET /api/profiles returns list of plugin profiles', async () => {
    const { get } = setup({ listProfiles: () => [PROFILE] });

    const response = await get('/api/profiles');

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual([PROFILE]);
  });

  it('keeps profile button with saved profile and button id only', async () => {
    const runProfileAction = vi.fn(async () => ({ ok: true as const }));
    const { post } = setup({ runProfileAction });
    const url = '/api/profiles/profile_1/actions/probe';
    expect((await post(url, { input: { token: 'ignored' } })).status).toBe(200);
    expect(runProfileAction.mock.calls).toEqual([['profile_1', 'probe']]);
  });

  it('creates plugin profile at POST /api/profiles', async () => {
    const createProfile = vi.fn(() => Promise.resolve(PROFILE));
    const { post } = setup({ createProfile });
    const request = {
      plugin: 'telegram',
      type: 'bot',
      name: 'Team bot',
      values: { chat: '42', token: 'secret' },
    };

    const response = await post('/api/profiles', request);

    expect(createProfile).toHaveBeenCalledWith(request);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual(PROFILE);
  });

  it.each([
    [{ type: 'bot', name: 'Bot', values: {} }],
    [{ plugin: 'telegram', type: 'bot', name: 'Bot' }],
    [{ plugin: 'telegram', type: 'bot', name: 'Bot', values: [] }],
    [{ plugin: 'telegram', type: 'bot', name: 3, values: {} }],
  ])(
    'returns 400 on POST /api/profiles with invalid body: %j',
    async (body) => {
      const { post } = setup();

      const response = await post('/api/profiles', body);

      expect(response.status).toBe(400);
    },
  );

  it("returns 422 INVALID when value doesn't match schema with error locations", async () => {
    const issues = [
      {
        code: 'value-required',
        message: "(root) must have required property 'token'",
        params: { path: ['token'] },
      },
    ];
    const { post } = setup({
      createProfile: () =>
        Promise.reject(
          new CoreError(
            'INVALID',
            { code: 'REJECTED', message: 'Invalid plugin profile values' },
            issues,
          ),
        ),
    });

    const response = await post('/api/profiles', {
      plugin: 'telegram',
      type: 'bot',
      name: 'Bot',
      values: {},
    });

    expect(response.status).toBe(422);
    expect(await response.json()).toEqual({
      error: {
        code: 'INVALID',
        reason: 'REJECTED',
        message: 'Invalid plugin profile values',
        issues,
      },
    });
  });

  it('updates only provided fields at PUT /api/profiles/:id', async () => {
    const updateProfile = vi.fn(() => Promise.resolve(PROFILE));
    const { put } = setup({ updateProfile });

    const renamed = await put('/api/profiles/profile_1', { name: 'New name' });
    const changed = await put('/api/profiles/profile_1', {
      values: { chat: '7' },
    });

    expect(updateProfile.mock.calls).toEqual([
      ['profile_1', { name: 'New name' }],
      ['profile_1', { values: { chat: '7' } }],
    ]);
    expect(renamed.status).toBe(200);
    expect(await changed.json()).toEqual(PROFILE);
  });

  it('returns 400 at PUT /api/profiles/:id when value is not an object', async () => {
    const { put } = setup();

    const response = await put('/api/profiles/profile_1', { values: 'token' });

    expect(response.status).toBe(400);
  });

  it('deletes profile and returns 204 at DELETE /api/profiles/:id', async () => {
    const deleteProfile = vi.fn(() => Promise.resolve());
    const { send } = setup({ deleteProfile });

    const response = await send('DELETE', '/api/profiles/profile_1');

    expect(deleteProfile).toHaveBeenCalledWith('profile_1');
    expect(response.status).toBe(204);
  });

  it('returns 404 NOT_FOUND for nonexistent plugin profile', async () => {
    const { send } = setup({
      deleteProfile: () =>
        Promise.reject(
          new CoreError('NOT_FOUND', {
            code: 'REJECTED',
            message: 'Plugin profile not found: profile_9',
          }),
        ),
    });

    const response = await send('DELETE', '/api/profiles/profile_9');

    expect(response.status).toBe(404);
  });
});

describe("keeps app's own functionality", () => {
  const LINK = { linked: true, target: '/usr/local/bin/yes-chef' };

  it('returns last checked update info at GET /api/update', async () => {
    const info = {
      current: '0.1.0',
      latest: '0.2.0',
      available: true,
      url: 'https://example.test/releases/0.2.0',
      checkedAt: '2026-12-11T00:00:00.000Z',
    };
    const { get } = setup(
      {},
      { system: { update: () => Promise.resolve(info) } },
    );

    const response = await get('/api/update');

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual(info);
  });

  it('GET /api/cli-link returns only connection status', async () => {
    const linkCli = vi.fn(() => Promise.resolve(LINK));
    const { get } = setup(
      {},
      {
        system: {
          cliLink: () => Promise.resolve({ linked: false, target: null }),
          linkCli,
        },
      },
    );

    const response = await get('/api/cli-link');

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ linked: false, target: null });
    expect(linkCli).not.toHaveBeenCalled();
  });

  it('POST /api/cli-link returns connection result after running', async () => {
    const linkCli = vi.fn(() => Promise.resolve(LINK));
    const { post } = setup({}, { system: { linkCli } });

    const response = await post('/api/cli-link');

    expect(linkCli).toHaveBeenCalledOnce();
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual(LINK);
  });
});

describe('task', () => {
  it('GET /api/tasks returns task list without filtering', async () => {
    const listTasks = vi.fn(() => [TASK]);
    const { get } = setup({ listTasks });

    const response = await get('/api/tasks');

    expect(listTasks).toHaveBeenCalledWith({});
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual([TASK]);
  });

  it('GET /api/tasks filters tasks by workflow and status', async () => {
    const listTasks = vi.fn(() => [TASK]);
    const { get } = setup({ listTasks });

    const response = await get(
      '/api/tasks?workflow=pr-review&status=action-required',
    );

    expect(response.status).toBe(200);
    expect(listTasks).toHaveBeenCalledWith({
      workflow: 'pr-review',
      status: 'action-required',
    });
  });

  it.each(['unknown', 'DONE', '', 'asking', 'waiting'])(
    'returns 400 INVALID when unknown status %j is provided',
    async (status) => {
      const listTasks = vi.fn(() => [TASK]);
      const { get } = setup({ listTasks });

      const response = await get(`/api/tasks?status=${status}`);

      expect(response.status).toBe(400);
      expect(await response.json()).toMatchObject({
        error: { code: 'INVALID' },
      });
      expect(listTasks).not.toHaveBeenCalled();
    },
  );

  it('GET /api/tasks/:id returns task and node-level results', async () => {
    const getTask = vi.fn(() => TASK_DETAIL);
    const { get } = setup({ getTask });

    const response = await get('/api/tasks/t1');

    expect(getTask).toHaveBeenCalledWith('t1');
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual(TASK_DETAIL);
  });

  it('decodes path ID from percent encoding', async () => {
    const getTask = vi.fn(() => TASK_DETAIL);
    const { get } = setup({ getTask });

    await get(`/api/tasks/${encodeURIComponent('작업 1')}`);

    expect(getTask).toHaveBeenCalledWith('작업 1');
  });

  it('GET /api/tasks/:id/events returns events record', async () => {
    const events: TaskEvent[] = [
      { seq: 1, at: '2026-12-11T00:00:00.000Z', kind: 'prompt', text: 'Start' },
    ];
    const getTaskEvents = vi.fn(() => Promise.resolve(events));
    const { get } = setup({ getTaskEvents });

    const response = await get('/api/tasks/t1/events');

    expect(getTaskEvents).toHaveBeenCalledWith('t1', undefined);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual(events);
  });

  it('GET /api/tasks/:id/events?after= returns events after the given number', async () => {
    const getTaskEvents = vi.fn(() => Promise.resolve([]));
    const { get } = setup({ getTaskEvents });

    const response = await get('/api/tasks/t1/events?after=3');

    expect(response.status).toBe(200);
    expect(getTaskEvents).toHaveBeenCalledWith('t1', 3);
  });

  it('GET /api/tasks/:id/events returns events after the given number limited by the specified count', async () => {
    const getTaskEvents = vi.fn(() => Promise.resolve([]));
    const { get } = setup({ getTaskEvents });

    const response = await get('/api/tasks/t1/events?after=3&limit=50');

    expect(response.status).toBe(200);
    expect(getTaskEvents).toHaveBeenCalledWith('t1', 3, 50);
  });

  it.each(['0', '-1', '1.5', 'abc', '', '01'])(
    'returns 400 INVALID if limit is not a positive integer %j',
    async (limit) => {
      const getTaskEvents = vi.fn(() => Promise.resolve([]));
      const { get } = setup({ getTaskEvents });

      const response = await get(`/api/tasks/t1/events?limit=${limit}`);

      expect(response.status).toBe(400);
      expect(getTaskEvents).not.toHaveBeenCalled();
    },
  );

  it.each(['-1', '1.5', 'abc', '', '1e3'])(
    'returns 400 INVALID if after is not a non-negative integer %j',
    async (after) => {
      const getTaskEvents = vi.fn(() => Promise.resolve([]));
      const { get } = setup({ getTaskEvents });

      const response = await get(`/api/tasks/t1/events?after=${after}`);

      expect(response.status).toBe(400);
      expect(await response.json()).toMatchObject({
        error: { code: 'INVALID' },
      });
      expect(getTaskEvents).not.toHaveBeenCalled();
    },
  );

  it('POST /api/tasks/:id/message accepts a message for the current run', async () => {
    const sendMessage = vi.fn(() => Promise.resolve(TASK));
    const { post } = setup({ sendMessage });

    const response = await post('/api/tasks/t1/message', {
      run: 'r1',
      text: 'Continue',
    });

    expect(response.status).toBe(200);
    expect(sendMessage).toHaveBeenCalledWith('t1', 'r1', 'Continue');
  });

  it.each([[{}], [{ text: 1 }], [{ text: 'Continue', run: 1 }]])(
    'POST /api/tasks/:id/message returns 400 INVALID if message body %j is invalid',
    async (body) => {
      const sendMessage = vi.fn(() => Promise.resolve(TASK));
      const { post } = setup({ sendMessage });

      const response = await post('/api/tasks/t1/message', body);

      expect(response.status).toBe(400);
      expect(await response.json()).toMatchObject({
        error: { code: 'INVALID' },
      });
      expect(sendMessage).not.toHaveBeenCalled();
    },
  );

  it('POST /api/tasks/:id/approval returns approval request response', async () => {
    const answerApproval = vi.fn(() => Promise.resolve(TASK));
    const { post } = setup({ answerApproval });

    const response = await post('/api/tasks/t1/approval', {
      id: 'a1',
      allow: false,
    });

    expect(answerApproval).toHaveBeenCalledWith('t1', 'a1', false);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual(TASK);
  });

  it('keeps answer per question for engine delivery', async () => {
    const answerApproval = vi.fn(() => Promise.resolve(TASK));
    const { post } = setup({ answerApproval });
    const answers = [['A', 'B'], ['Other']];
    expect(
      (await post('/api/tasks/t1/approval', { id: 'a1', answers })).status,
    ).toBe(200);
    expect(answerApproval).toHaveBeenCalledWith('t1', 'a1', answers);
  });

  it.each([
    [{ id: 'a1' }],
    [{ id: 'a1', allow: 'yes' }],
    [{ allow: true }],
    [{ id: 'q', allow: true, answers: [['A']] }],
    [{ id: 'q', answers: [[]] }],
  ])(
    'POST /api/tasks/:id/approval returns 400 INVALID for POST body %j',
    async (body) => {
      const answerApproval = vi.fn(() => Promise.resolve(TASK));
      const { post } = setup({ answerApproval });

      const response = await post('/api/tasks/t1/approval', body);

      expect(response.status).toBe(400);
      expect(answerApproval).not.toHaveBeenCalled();
    },
  );

  it('isolates review decisions and submitted values by run and endpoint', async () => {
    const submitComposition = vi.fn(() => Promise.resolve(TASK));
    const submitReview = vi.fn(() => Promise.resolve(TASK));
    const { post } = setup({ submitComposition, submitReview });
    const value = { run: 'r1', draft: { value: 'yes' } };
    const decision = { run: 'r2', action: 'finish' };
    expect((await post('/api/tasks/t1/compose', value)).status).toBe(200);
    expect((await post('/api/tasks/t1/review', decision)).status).toBe(200);
    expect(submitComposition).toHaveBeenCalledWith('t1', 'r1', value.draft);
    expect(submitReview).toHaveBeenCalledWith('t1', 'r2', { action: 'finish' });
    expect((await post('/api/tasks/t1/review', value)).status).toBe(400);
    expect((await post('/api/tasks/t1/compose', decision)).status).toBe(400);
    expect(
      (await post('/api/tasks/t1/compose', { draft: value.draft })).status,
    ).toBe(400);
  });

  it.each(['interrupt', 'close'] as const)(
    'accepts an optional note with %s',
    async (action) => {
      const control = vi.fn(() => Promise.resolve(TASK));
      const { post } = setup({ [action]: control });
      const path = `/api/tasks/t1/${action}`;
      expect((await post(path, { memo: 'Check' })).status).toBe(200);
      expect(control).toHaveBeenCalledWith('t1', 'Check');
      expect((await post(path, { memo: 1 })).status).toBe(400);
      expect(control).toHaveBeenCalledTimes(1);
    },
  );

  it.each(['proceed', 'rerun', 'close', 'resume', 'interrupt'] as const)(
    'POST /api/tasks/:id/%s calls the corresponding engine operation and returns the task',
    async (action) => {
      const control = vi.fn(() => Promise.resolve(TASK));
      const { post } = setup({ [action]: control });

      const response = await post(
        `/api/tasks/t1/${action}`,
        action === 'proceed' ? { run: 'r1' } : undefined,
      );

      expect(control).toHaveBeenCalledWith(
        't1',
        ...(action === 'proceed' ? ['r1'] : []),
      );
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual(TASK);
    },
  );
});

describe('screen file', () => {
  const INDEX = '<!doctype html><title>yes-chef</title>';
  const SCRIPT = 'console.log("yes-chef");';
  let root: string;
  let viewDir: string;

  beforeAll(() => {
    // Place a private file next to the UI directory to test parent directory traversal.
    root = mkdtempSync(join(tmpdir(), 'yes-chef-view-'));
    viewDir = join(root, 'view');
    mkdirSync(join(viewDir, 'assets'), { recursive: true });
    writeFileSync(join(viewDir, 'index.html'), INDEX);
    writeFileSync(join(viewDir, 'assets', 'app.js'), SCRIPT);
    writeFileSync(join(root, 'secret.txt'), 'SECRET');
  });

  afterAll(() => {
    rmSync(root, { recursive: true, force: true });
  });

  it('serves files from the UI directory', async () => {
    const { get } = setup({}, { viewDir });

    const response = await get('/assets/app.js');

    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toContain('javascript');
    expect(await response.text()).toBe(SCRIPT);
  });

  it.each(['/', '/index.html', '/tasks/t1', '/assets/nowhere.js'])(
    'serves index.html for %s because the UI uses hash routing',
    async (path) => {
      const { get } = setup({}, { viewDir });

      const response = await get(path);

      expect(response.status).toBe(200);
      expect(response.headers.get('content-type')).toContain('text/html');
      expect(await response.text()).toBe(INDEX);
    },
  );

  it('requests revalidation so app updates replace stale assets', async () => {
    const { get } = setup({}, { viewDir });

    expect((await get('/')).headers.get('cache-control')).toBe('no-cache');
    expect((await get('/assets/app.js')).headers.get('cache-control')).toBe(
      'no-cache',
    );
  });

  it.each(['/api', '/api/nowhere'])(
    'returns 404 NOT_FOUND for non-existent API path %s',
    async (path) => {
      const { get } = setup({}, { viewDir });

      const response = await get(path);

      expect(response.status).toBe(404);
      expect(await response.json()).toMatchObject({
        error: { code: 'NOT_FOUND' },
      });
    },
  );

  it.each([
    '/../secret.txt',
    '/%2e%2e/secret.txt',
    '/..%2fsecret.txt',
    '/assets/..%2f..%2fsecret.txt',
    '/..%5csecret.txt',
    '/assets/%2e%2e%5c%2e%2e%5csecret.txt',
    `/${'..%2f'.repeat(8)}etc/hosts`,
  ])('cannot read file outside UI directory as %s', async (path) => {
    const { app } = setup({}, { viewDir });

    const response = await app.request(path, { headers: LOCAL });

    expect(await response.text()).not.toContain('SECRET');
  });

  it('rejects request from another host with screen file', async () => {
    const { app } = setup({}, { viewDir });

    const response = await app.request('/', {
      headers: { host: `evil.example.com:${PORT}` },
    });

    expect(response.status).toBe(403);
  });
});

describe('GET /api/stream', () => {
  it('subscribes to workflow engine via SSE and disconnects subscription when connection is terminated', async () => {
    const unsubscribe = vi.fn();
    const subscribe = vi.fn(() => unsubscribe);
    const { get } = setup({ subscribe });

    const response = await get('/api/stream');
    await response.body!.cancel();

    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toContain('text/event-stream');
    expect(subscribe).toHaveBeenCalledOnce();
    await vi.waitFor(() => expect(unsubscribe).toHaveBeenCalledOnce());
  });
});

describe('CLI inside node', () => {
  it.each([
    ['', 'summary'],
    ['?view=map', 'map'],
    ['?view=output', 'output'],
  ])(
    'passes the context view %s and run to the engine',
    async (query, view) => {
      const result = { node: 'plan', format: 'text' as const, consumers: {} };
      const getRunContext = vi.fn(async () => result);
      const { get } = setup({ getRunContext });
      const response = await get(`/api/runs/r1/context${query}`);
      expect(getRunContext).toHaveBeenCalledWith('r1', view);
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual(result);
    },
  );

  it('rejects unknown views before reading any task data', async () => {
    const { get } = setup({});
    expect((await get('/api/runs/r1/context?view=unknown')).status).toBe(400);
  });

  it('asks the engine for just one result in the active task', async () => {
    const result = { name: 'Plan', result: false };
    const getRunResult = vi.fn(() => result);
    const { get } = setup({ getRunResult });
    const response = await get('/api/runs/r1/results/plan');
    expect(getRunResult).toHaveBeenCalledWith('r1', 'plan');
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual(result);
  });

  it('reads one completed round of the active node', async () => {
    const value = [
      {
        runID: 'previous',
        node: 'content',
        round: { loop: 'compose', number: 2 },
        result: null,
      },
    ];
    const getRunHistory = vi.fn(() => value);
    const { get } = setup({ getRunHistory });
    const response = await get('/api/runs/r1/rounds/2');
    expect(getRunHistory).toHaveBeenCalledWith('r1', 2);
    expect(await response.json()).toEqual(value);
  });

  it.each(['0', '-1', '1.5', 'abc', '01', '9007199254740992'])(
    'rejects invalid round %s before reading the task',
    async (round) => {
      const getRunHistory = vi.fn();
      const { get } = setup({ getRunHistory });
      expect((await get('/api/runs/r1/rounds/' + round)).status).toBe(400);
      expect(getRunHistory).not.toHaveBeenCalled();
    },
  );

  it('GET /api/runs/:run/task returns the task of node execution', async () => {
    const getTaskByRunId = vi.fn(() => TASK_DETAIL);
    const { get } = setup({ getTaskByRunId });

    const response = await get('/api/runs/r1/task');

    expect(getTaskByRunId).toHaveBeenCalledWith('r1');
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual(TASK_DETAIL);
  });

  it.each(['{"summary":"Good"}', ''])(
    'POST /api/runs/:run/done returns 200 with result text %j as-is',
    async (result) => {
      const declareDone = vi.fn(() => Promise.resolve({ ok: true as const }));
      const { post } = setup({ declareDone });

      const response = await post('/api/runs/r1/done', { result });

      expect(declareDone).toHaveBeenCalledWith('r1', result);
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({ ok: true });
    },
  );

  it('POST /api/runs/:run/done returns 422 with reason when result is rejected', async () => {
    const rejected = new CoreError('INVALID', {
      code: 'OUTPUT_SCHEMA',
      message: 'summary: required.',
      params: {
        node: 'n',
        nodeName: 'Review',
        detail: [
          {
            code: 'value-required',
            message: 'summary: required.',
            params: { path: ['summary'] },
          },
        ],
      },
    });
    const { post } = setup({ declareDone: () => Promise.reject(rejected) });

    const response = await post('/api/runs/r1/done', { result: '{}' });

    expect(response.status).toBe(422);
    expect(await response.json()).toEqual({
      error: {
        code: 'INVALID',
        reason: 'OUTPUT_SCHEMA',
        message: rejected.message,
        params: {
          node: 'n',
          nodeName: 'Review',
          detail: [
            {
              code: 'value-required',
              message: 'summary: required.',
              params: { path: ['summary'] },
            },
          ],
        },
      },
    });
  });

  it.each([[{}], [{ result: { summary: 'Good' } }]])(
    'POST /api/runs/:run/done returns 400 INVALID when body %j is invalid',
    async (body) => {
      const declareDone = vi.fn(() => Promise.resolve({ ok: true as const }));
      const { post } = setup({ declareDone });

      const response = await post('/api/runs/r1/done', body);

      expect(response.status).toBe(400);
      expect(declareDone).not.toHaveBeenCalled();
    },
  );

  it('POST /api/runs/:run/ask accepts request without body like CLI', async () => {
    const declareAsk = vi.fn(() => Promise.resolve({ ok: true as const }));
    const { app } = setup({ declareAsk });

    const response = await app.request('/api/runs/r1/ask', {
      method: 'POST',
      headers: LOCAL,
    });

    expect(declareAsk).toHaveBeenCalledWith('r1');
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ok: true });
  });

  it('POST /api/runs/:run/ask returns 422 error with the same reason if rejected', async () => {
    const rejected = new CoreError('INVALID', {
      code: 'LIST_ASK',
      message: 'No question.',
    });
    const { post } = setup({ declareAsk: () => Promise.reject(rejected) });

    const response = await post('/api/runs/r1/ask');

    expect(response.status).toBe(422);
    expect(await response.json()).toEqual({
      error: { code: 'INVALID', reason: 'LIST_ASK', message: rejected.message },
    });
  });

  it('keeps ApiError if workflow engine rejects the node execution', async () => {
    const { post } = setup({
      declareDone: () =>
        Promise.reject(
          new CoreError('NOT_FOUND', {
            code: 'REJECTED',
            message: 'Run ended.',
          }),
        ),
    });

    const response = await post('/api/runs/r1/done', { result: '' });

    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({
      error: { code: 'NOT_FOUND', reason: 'REJECTED', message: 'Run ended.' },
    });
  });
});

describe('keeps workflow', () => {
  const SUMMARY: WorkflowSummary = {
    id: 'pr-review',
    name: 'PR review',
    triggers: [{ id: 'manual', on: 'manual' }],
    counts: { active: 1, attention: 0, finished: 2 },
  };

  it('returns workflow list via GET /api/workflows', async () => {
    const { get } = setup({
      listWorkflows: () => Promise.resolve([SUMMARY]),
    });

    const response = await get('/api/workflows');

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual([SUMMARY]);
  });

  it('keeps review requests read-only for the calling turn and still permits validation', async () => {
    const reviewWorkflow = vi.fn(async () => ({
      ...WORKFLOW,
      totalTasks: 0,
      priorTasks: 0,
      sample: [],
    }));
    const updateWorkflow = vi.fn(async () => WORKFLOW);
    const validateWorkflow = vi.fn(async () => ({
      errors: [],
      warnings: [],
      definition: WORKFLOW.definition,
    }));
    const { app } = setup({
      reviewWorkflow,
      updateWorkflow,
      validateWorkflow,
      chatRestriction: (id) => (id === 'chat_1' ? 'review' : undefined),
    });
    const read = await fromChat(
      app,
      'GET',
      '/api/workflows/pr-review/review',
      undefined,
    );
    expect(read.status).toBe(200);
    expect(reviewWorkflow).toHaveBeenCalledWith('pr-review', {
      chat: 'chat_1',
    });
    const input = { definition: WORKFLOW.definition };
    for (const [method, path] of [
      ['PUT', '/api/workflows/pr-review'],
      ['PUT', '/api/workflows/validate'],
      ['DELETE', '/api/workflows/validate'],
      ['POST', '/api/workflows'],
      ['POST', '/api/workflows/pr-review/trigger'],
      ['POST', '/api/profiles'],
    ] as const) {
      const response = await fromChat(app, method, path, input);
      expect(response.status).toBe(403);
      expect(await response.json()).toMatchObject({
        error: { reason: 'WORKFLOW_REVIEW_ONLY' },
      });
    }
    expect(updateWorkflow).not.toHaveBeenCalled();
    expect(
      (await fromChat(app, 'POST', '/api/workflows/validate', input)).status,
    ).toBe(200);
    expect(
      (await fromChat(app, 'PUT', '/api/workflows/pr-review', input, 'chat_2'))
        .status,
    ).toBe(200);
  });

  it('forwards strict checks for both creation and updates with the conversation ID', async () => {
    const createWorkflow = vi.fn(async () => WORKFLOW);
    const updateWorkflow = vi.fn(async () => WORKFLOW);
    const { app } = setup({ createWorkflow, updateWorkflow });
    for (const [method, suffix] of [
      ['POST', ''],
      ['PUT', '/pr-review'],
    ] as const) {
      const response = await app.request('/api/workflows' + suffix, {
        method,
        headers: {
          ...LOCAL,
          'Content-Type': 'application/json',
          'X-Yes-Chef-Chat': 'chat-id',
        },
        body: JSON.stringify({ definition: WORKFLOW.definition, strict: true }),
      });
      expect(response.status).toBe(200);
    }
    const options = { strict: true, chat: 'chat-id' };
    expect(createWorkflow).toHaveBeenCalledWith(
      undefined,
      WORKFLOW.definition,
      options,
    );
    expect(updateWorkflow).toHaveBeenCalledWith(
      'pr-review',
      WORKFLOW.definition,
      options,
    );
  });

  it('creates a workflow with ID and definition via POST /api/workflows', async () => {
    const createWorkflow = vi.fn(() => Promise.resolve(WORKFLOW));
    const { post } = setup({ createWorkflow });

    const response = await post('/api/workflows', {
      id: 'pr-review',
      definition: WORKFLOW.definition,
    });

    expect(createWorkflow).toHaveBeenCalledWith(
      'pr-review',
      WORKFLOW.definition,
    );
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual(WORKFLOW);
  });

  it('POST /api/workflows passes workflow engine without ID and returns the ID created by workflow engine', async () => {
    const made = { ...WORKFLOW, id: 'workflow_k3f9x2ab' };
    const createWorkflow = vi.fn(() => Promise.resolve(made));
    const { post } = setup({ createWorkflow });

    const response = await post('/api/workflows', {
      definition: WORKFLOW.definition,
    });

    expect(createWorkflow).toHaveBeenCalledWith(undefined, WORKFLOW.definition);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual(made);
  });

  it.each([
    [{ id: 1, definition: {} }],
    [{ id: null, definition: {} }],
    [{ id: 'pr-review' }],
    [{}],
  ])(
    'returns 400 INVALID for the body %j in POST /api/workflows',
    async (body) => {
      const createWorkflow = vi.fn(() => Promise.resolve(WORKFLOW));
      const { post } = setup({ createWorkflow });

      const response = await post('/api/workflows', body);

      expect(response.status).toBe(400);
      expect(await response.json()).toMatchObject({
        error: { code: 'INVALID' },
      });
      expect(createWorkflow).not.toHaveBeenCalled();
    },
  );

  it('returns validation result without saving in POST /api/workflows/validate', async () => {
    const result = {
      definition: null,
      errors: [{ code: 'no-start', message: 'Missing start node.' }],
      warnings: [],
    };
    const validateWorkflow = vi.fn(() => Promise.resolve(result));
    const { post } = setup({ validateWorkflow });

    const response = await post('/api/workflows/validate', {
      definition: { name: 'Partial definition' },
    });

    expect(validateWorkflow).toHaveBeenCalledWith({
      name: 'Partial definition',
    });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual(result);
  });

  it('POST /api/workflows/validate returns 400 INVALID for a missing definition', async () => {
    const { post } = setup();

    const response = await post('/api/workflows/validate', {});

    expect(response.status).toBe(400);
  });

  it('GET /api/workflows/:id returns definition and validation result', async () => {
    const getWorkflow = vi.fn(() => Promise.resolve(WORKFLOW));
    const { get } = setup({ getWorkflow });

    const response = await get('/api/workflows/pr-review');

    expect(getWorkflow).toHaveBeenCalledWith('pr-review');
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual(WORKFLOW);
  });

  it('returns original source only on the explicit recovery route', async () => {
    const raw = { id: 'broken', source: '{"version":1,\n' };
    const getWorkflowSource = vi.fn(async () => raw);
    const { get } = setup({ getWorkflowSource });
    const response = await get('/api/workflows/broken/source');
    expect(getWorkflowSource).toHaveBeenCalledWith('broken');
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual(raw);
  });

  it('PUT /api/workflows/:id updates the definition', async () => {
    const updateWorkflow = vi.fn(() => Promise.resolve(WORKFLOW));
    const { put } = setup({ updateWorkflow });

    const response = await put('/api/workflows/pr-review', {
      definition: WORKFLOW.definition,
    });

    expect(updateWorkflow).toHaveBeenCalledWith(
      'pr-review',
      WORKFLOW.definition,
    );
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual(WORKFLOW);
  });

  it('PUT /api/workflows/:id returns 400 INVALID for a missing definition', async () => {
    const updateWorkflow = vi.fn(() => Promise.resolve(WORKFLOW));
    const { put } = setup({ updateWorkflow });

    const response = await put('/api/workflows/pr-review', {});

    expect(response.status).toBe(400);
    expect(updateWorkflow).not.toHaveBeenCalled();
  });

  it('requires an explicit, nonempty task selection to delete workflow history', async () => {
    const deleteTaskHistory = vi.fn(() => Promise.resolve());
    const { post } = setup({ deleteTaskHistory });
    const path = '/api/workflows/pr-review/history/delete';
    for (const body of [
      {},
      { taskIds: [] },
      { taskIds: [''] },
      { taskIds: [42] },
    ]) {
      expect((await post(path, body)).status).toBe(400);
    }
    expect(deleteTaskHistory).not.toHaveBeenCalled();
    expect((await post(path, { taskIds: ['a', 'b'] })).status).toBe(204);
    expect(deleteTaskHistory).toHaveBeenCalledWith('pr-review', ['a', 'b']);
  });

  it('DELETE /api/workflows/:id deletes the workflow and returns 204', async () => {
    const deleteWorkflow = vi.fn(() => Promise.resolve());
    const { send } = setup({ deleteWorkflow });

    const response = await send('DELETE', '/api/workflows/pr-review');

    expect(deleteWorkflow).toHaveBeenCalledWith('pr-review');
    expect(response.status).toBe(204);
    expect(await response.text()).toBe('');
  });

  it.each([
    [
      { trigger: 'manual', input: 'PR 123' },
      { trigger: 'manual', input: 'PR 123' },
    ],
    [
      { trigger: 'manual', input: null },
      { trigger: 'manual', input: null },
    ],
    [
      { trigger: 'pick', items: ['PR-1'], extra: 1 },
      { trigger: 'pick', items: ['PR-1'] },
    ],
  ])(
    'POST /api/workflows/:id/tasks maps body %j to %j and creates a task',
    async (body, request) => {
      const createTask = vi.fn(() => Promise.resolve(TASK));
      const { post } = setup({ createTask });

      const response = await post('/api/workflows/pr-review/tasks', body);

      expect(createTask).toHaveBeenCalledWith('pr-review', request);
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual(TASK);
    },
  );

  it.each([[{}], [{ trigger: 1 }], [{ trigger: 'pick', items: [3] }]])(
    'POST /api/workflows/:id/tasks returns 400 INVALID if body %j is invalid',
    async (body) => {
      const createTask = vi.fn(() => Promise.resolve(TASK));
      const { post } = setup({ createTask });

      const response = await post('/api/workflows/pr-review/tasks', body);

      expect(response.status).toBe(400);
      expect(createTask).not.toHaveBeenCalled();
    },
  );

  it.each([
    [{ input: { pr: 123 } }, { pr: 123 }],
    [{ input: 'PR 123' }, 'PR 123'],
    [{ input: null }, null],
    [{}, null],
  ])(
    'POST /api/workflows/:id/trigger creates a task from CLI request body %j with input %j',
    async (body, input) => {
      const triggerByCli = vi.fn(() => Promise.resolve(TASK));
      const { post } = setup({ triggerByCli });

      const response = await post('/api/workflows/pr-review/trigger', body);

      expect(triggerByCli).toHaveBeenCalledWith('pr-review', input, undefined);
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual(TASK);
    },
  );

  it('forwards the requested CLI trigger ID separately from user input', async () => {
    const triggerByCli = vi.fn(() => Promise.resolve(TASK));
    const { post } = setup({ triggerByCli });
    const response = await post('/api/workflows/pr-review/trigger', {
      trigger: 'release',
      input: { trigger: 'embedded' },
    });
    expect(response.status).toBe(200);
    expect(triggerByCli).toHaveBeenCalledWith(
      'pr-review',
      { trigger: 'embedded' },
      'release',
    );
  });

  describe('keeps selection list', () => {
    const LIST: ListState = {
      status: 'idle',
      items: [{ id: 'PR-1', title: 'First PR', data: { pr: 1 } }],
      fetchedAt: '2026-12-11T00:00:00.000Z',
      taken: [],
    };

    it('GET .../triggers/:trigger/list returns the last fetched list', async () => {
      const getList = vi.fn(() => Promise.resolve(LIST));
      const { get } = setup({ getList });

      const response = await get('/api/workflows/pr-review/triggers/pick/list');

      expect(getList).toHaveBeenCalledWith('pr-review', 'pick');
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual(LIST);
    });

    it('POST .../triggers/:trigger/list/refresh starts a refresh', async () => {
      const fetching: ListState = { ...LIST, status: 'fetching' };
      const refreshList = vi.fn(() => Promise.resolve(fetching));
      const { post } = setup({ refreshList });

      const response = await post(
        '/api/workflows/pr-review/triggers/pick/list/refresh',
      );

      expect(refreshList).toHaveBeenCalledWith('pr-review', 'pick');
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual(fetching);
    });
  });
});

/** Carry the conversation ID header as if it were in a CLI. */
function fromChat(
  app: ReturnType<typeof setup>['app'],
  method: string,
  path: string,
  body: unknown,
  chat = 'chat_1',
) {
  return app.request(path, {
    method,
    headers: {
      ...LOCAL,
      'content-type': 'application/json',
      'X-Yes-Chef-Chat': chat,
    },
    body: JSON.stringify(body),
  });
}

describe('handles assistant conversation', () => {
  const CHAT: ChatRecord = {
    id: 'chat_1',
    title: 'Review workflow',
    agent: 'claude',
    model: 'sonnet',
    status: 'running',
    createdAt: '2026-12-11T00:00:00.000Z',
    updatedAt: '2026-12-11T00:00:00.000Z',
  };

  it('GET /api/chats returns chat list', async () => {
    const { get } = setup({ listChats: () => [CHAT] });

    const response = await get('/api/chats');

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual([CHAT]);
  });

  it('POST /api/chats creates a chat with first message, agent, model, permission mode, and target workflow', async () => {
    const createChat = vi.fn(() => Promise.resolve(CHAT));
    const { post } = setup({ createChat });
    const request = {
      agent: 'claude',
      model: 'opus',
      permission: 'plan',
      effort: 'high',
      text: 'Create a review workflow',
      workflows: ['pr-review'],
    };

    const response = await post('/api/chats', request);

    expect(createChat).toHaveBeenCalledWith(request);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual(CHAT);
  });

  it('POST /api/chats does not pass excessive items', async () => {
    const createChat = vi.fn(() => Promise.resolve(CHAT));
    const { post } = setup({ createChat });

    await post('/api/chats', {
      agent: 'claude',
      model: 'sonnet',
      text: 'Hello',
    });

    expect(createChat).toHaveBeenCalledWith({
      agent: 'claude',
      model: 'sonnet',
      text: 'Hello',
    });
  });

  it.each([
    [{ text: 'Hello' }],
    [{ agent: 'claude' }],
    [{ agent: 'claude', text: 'Hello' }],
    [
      {
        agent: 'claude',
        model: 'sonnet',
        text: 'Hello',
        workflows: 'pr-review',
      },
    ],
    [{ agent: 'claude', model: 'sonnet', text: 'Hello', workflows: [1] }],
    [{ agent: 'claude', text: 'Hello', model: 3 }],
  ])('POST /api/chats returns 400 if body is invalid: %j', async (body) => {
    const createChat = vi.fn(() => Promise.resolve(CHAT));
    const { post } = setup({ createChat });

    const response = await post('/api/chats', body);

    expect(response.status).toBe(400);
    expect(createChat).not.toHaveBeenCalled();
  });

  it('returns 422 INVALID if agent is unknown', async () => {
    const { post } = setup({
      createChat: () =>
        Promise.reject(
          new CoreError('INVALID', {
            code: 'REJECTED',
            message: 'Unavailable agent',
          }),
        ),
    });

    const response = await post('/api/chats', {
      agent: 'x',
      model: 'sonnet',
      text: 'Hello',
    });

    expect(response.status).toBe(422);
  });

  it('GET /api/chats/:id returns the chat record', async () => {
    const events: ChatEvent[] = [
      { seq: 3, at: '2026-12-11T00:00:00.000Z', kind: 'user', text: 'Hello' },
    ];
    const getChatEvents = vi.fn(() => Promise.resolve(events));
    const { get } = setup({ getChat: () => CHAT, getChatEvents });

    const chat = await get('/api/chats/chat_1');
    const all = await get('/api/chats/chat_1/events');
    const after = await get('/api/chats/chat_1/events?after=2');
    const bad = await get('/api/chats/chat_1/events?after=x');

    expect(await chat.json()).toEqual(CHAT);
    expect(await all.json()).toEqual(events);
    expect(after.status).toBe(200);
    expect(getChatEvents.mock.calls).toEqual([
      ['chat_1', undefined],
      ['chat_1', 2],
    ]);
    expect(bad.status).toBe(400);
  });

  it('returns 404 for a non-existent conversation', async () => {
    const { get } = setup({
      getChat: () => {
        throw new CoreError('NOT_FOUND', {
          code: 'REJECTED',
          message: 'Assistant conversation not found',
        });
      },
    });

    expect((await get('/api/chats/chat_9')).status).toBe(404);
  });

  it.each([{ model: 'opus' }, { agent: 'other' }])(
    'rejects agent and model changes for an existing conversation %j',
    async (change) => {
      const { post } = setup();
      expect(
        (
          await post('/api/chats/chat_1/message', {
            text: 'Continue',
            ...change,
          })
        ).status,
      ).toBe(400);
    },
  );

  it('saves and clears chat permissions without a message', async () => {
    const setChatPermission = vi.fn(() => Promise.resolve(CHAT));
    const { post } = setup({ setChatPermission });
    for (const permission of ['plan', '']) {
      expect(
        (await post('/api/chats/chat_1/permission', { permission })).status,
      ).toBe(200);
      expect(setChatPermission).toHaveBeenCalledWith('chat_1', permission);
    }
    expect((await post('/api/chats/chat_1/permission', {})).status).toBe(400);
  });

  it('passes text and target workflow, plus edit permission mode in POST /api/chats/:id/message', async () => {
    const sendChatMessage = vi.fn(() => Promise.resolve(CHAT));
    const { post } = setup({ sendChatMessage });

    await post('/api/chats/chat_1/message', { text: 'Continue' });
    await post('/api/chats/chat_1/message', {
      text: 'This too',
      workflows: ['a', 'b'],
      permission: 'plan',
      effort: '',
    });

    expect(sendChatMessage.mock.calls).toEqual([
      ['chat_1', { text: 'Continue' }],
      [
        'chat_1',
        {
          text: 'This too',
          workflows: ['a', 'b'],
          permission: 'plan',
          effort: '',
        },
      ],
    ]);
  });

  it('accepts a choice reply only with a valid optional event sequence', async () => {
    const sendChatMessage = vi.fn(() => Promise.resolve(CHAT));
    const { post } = setup({ sendChatMessage });
    const reply = { text: 'Reply', replyTo: 9 };
    expect((await post('/api/chats/chat_1/message', reply)).status).toBe(200);
    for (const replyTo of [0, -1, '9', 1.5]) {
      expect(
        (await post('/api/chats/chat_1/message', { ...reply, replyTo })).status,
      ).toBe(400);
    }
    expect(sendChatMessage.mock.calls).toEqual([['chat_1', reply]]);
  });

  it('forwards POST /api/chats/:id/approval and interrupt to the workflow engine', async () => {
    const answerChatApproval = vi.fn(() => Promise.resolve(CHAT));
    const interruptChat = vi.fn(() => Promise.resolve(CHAT));
    const { post } = setup({ answerChatApproval, interruptChat });

    const answered = await post('/api/chats/chat_1/approval', {
      id: 'a1',
      allow: false,
    });
    const stopped = await post('/api/chats/chat_1/interrupt');

    expect(answerChatApproval).toHaveBeenCalledWith('chat_1', 'a1', false);
    expect(interruptChat).toHaveBeenCalledWith('chat_1');
    expect(answered.status).toBe(200);
    expect(stopped.status).toBe(200);
  });

  it('returns 204 on DELETE /api/chats/:id, returns 409 if in progress', async () => {
    const deleteChat = vi
      .fn<(id: string) => Promise<void>>()
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(
        new CoreError('CONFLICT', { code: 'REJECTED', message: 'Responding' }),
      );
    const { send } = setup({ deleteChat });

    const deleted = await send('DELETE', '/api/chats/chat_1');
    const busy = await send('DELETE', '/api/chats/chat_2');

    expect(deleted.status).toBe(204);
    expect(busy.status).toBe(409);
    expect(deleteChat.mock.calls).toEqual([['chat_1'], ['chat_2']]);
  });

  it("returns the workflow definition's JSON Schema via GET /api/workflow-schema", async () => {
    const schema = { type: 'object', required: ['version'] };
    const { get } = setup({ getWorkflowSchema: () => schema });

    const response = await get('/api/workflow-schema');

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual(schema);
  });
});

describe('handles CLI requests from assistant conversation', () => {
  const PROFILE: ProfileInfo = {
    id: 'profile_1',
    plugin: 'telegram',
    type: 'bot',
    name: 'Team bot',
    values: {},
    secrets: [],
    createdAt: '2026-12-11T00:00:00.000Z',
    updatedAt: '2026-12-11T00:00:00.000Z',
  };

  it('includes the conversation ID in headers when creating or modifying a workflow', async () => {
    const createWorkflow = vi.fn(() => Promise.resolve(WORKFLOW));
    const updateWorkflow = vi.fn(() => Promise.resolve(WORKFLOW));
    const { app } = setup({ createWorkflow, updateWorkflow });

    await fromChat(app, 'POST', '/api/workflows', {
      definition: WORKFLOW.definition,
    });
    await fromChat(app, 'PUT', '/api/workflows/pr-review', {
      definition: WORKFLOW.definition,
    });

    expect(createWorkflow).toHaveBeenCalledWith(
      undefined,
      WORKFLOW.definition,
      { chat: 'chat_1' },
    );
    expect(updateWorkflow).toHaveBeenCalledWith(
      'pr-review',
      WORKFLOW.definition,
      { chat: 'chat_1' },
    );
  });

  it('passes the chat ID and withoutSecrets flag when creating or updating a plugin profile', async () => {
    const createProfile = vi.fn(() => Promise.resolve(PROFILE));
    const updateProfile = vi.fn(() => Promise.resolve(PROFILE));
    const { app } = setup({ createProfile, updateProfile });
    const request = {
      plugin: 'telegram',
      type: 'bot',
      name: 'Team bot',
      values: { chat: '42' },
      withoutSecrets: true,
    };

    await fromChat(app, 'POST', '/api/profiles', request);
    await fromChat(app, 'PUT', '/api/profiles/profile_1', {
      values: { chat: '7' },
      withoutSecrets: true,
    });

    expect(createProfile).toHaveBeenCalledWith(request, { chat: 'chat_1' });
    expect(updateProfile).toHaveBeenCalledWith(
      'profile_1',
      { values: { chat: '7' }, withoutSecrets: true },
      { chat: 'chat_1' },
    );
  });

  it('returns 400 when secretless storage display is neither true nor false', async () => {
    const createProfile = vi.fn(() => Promise.resolve(PROFILE));
    const { post } = setup({ createProfile });

    const response = await post('/api/profiles', {
      plugin: 'telegram',
      type: 'bot',
      name: 'Bot',
      values: {},
      withoutSecrets: 'yes',
    });

    expect(response.status).toBe(400);
    expect(createProfile).not.toHaveBeenCalled();
  });

  it('keeps conversation id when header is empty', async () => {
    const createWorkflow = vi.fn(() => Promise.resolve(WORKFLOW));
    const { app } = setup({ createWorkflow });

    await fromChat(
      app,
      'POST',
      '/api/workflows',
      { definition: WORKFLOW.definition },
      ' ',
    );

    expect(createWorkflow).toHaveBeenCalledWith(undefined, WORKFLOW.definition);
  });
});

it('exposes Cron status, previews and pause updates without accepting malformed dates', async () => {
  const pause = { startAt: '2026-12-24T01:00:00.000Z', endAt: null };
  const status = {
    trigger: 'review',
    recent: [],
    runningAt: null,
    lastRunAt: null,
    nextRunAt: null,
    pause,
  };
  const getCron = vi.fn(async () => [status]);
  const previewCron = vi.fn(async () => ({
    pause,
    firstAt: null,
    count: null,
    more: false,
  }));
  const setCronPause = vi.fn(async () => status);
  const { get, post, put } = setup({ getCron, previewCron, setCronPause });
  const route = '/api/workflows/example/triggers/review/cron';
  expect(await (await get('/api/workflows/example/cron')).json()).toEqual([
    status,
  ]);
  expect((await post(route + '/preview', { period: 'hold' })).status).toBe(200);
  expect(previewCron).toHaveBeenCalledWith('example', 'review', 'hold');
  expect((await put(route + '/pause', { pause })).status).toBe(200);
  expect(setCronPause).toHaveBeenCalledWith('example', 'review', { pause });
  expect((await put(route + '/pause', { pause: null })).status).toBe(200);
  expect(
    (await put(route + '/pause', { pause: { ...pause, endAt: 'tomorrow' } }))
      .status,
  ).toBe(400);
  expect((await post(route + '/preview', { period: 'invalid' })).status).toBe(
    400,
  );
  expect(setCronPause).toHaveBeenCalledTimes(2);
});
