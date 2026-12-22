import {
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rm,
  stat,
  writeFile,
} from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type {
  ApiError,
  PluginInfo,
  TaskDetail,
  TaskEvent,
  TaskRecord,
} from './api-types.js';
import type { ProfileInfo } from './profiles/types.js';
import { createConfigStore } from './config/config-store.js';
import { API_URL_ENV } from './agents/node-cli.js';
import {
  createBuiltinAdapters,
  startCore,
  type CoreOptions,
  type RunningCore,
} from './index.js';
import { FakeAdapter } from './test-support/fake-adapter.js';
import { agentNode, pluginNode, workflow } from './test-support/workflows.js';

let home: string;
let core: RunningCore | undefined;
let adapter: FakeAdapter;

beforeEach(async () => {
  home = await mkdtemp(join(tmpdir(), 'yes-chef-core-'));
});

afterEach(async () => {
  await core?.close();
  core = undefined;
  await rm(home, { recursive: true, force: true });
});

/** Update checks prevent GitHub calls in tests. */
const offline: typeof fetch = () => Promise.reject(new Error('offline'));

async function open(options: Partial<CoreOptions> = {}): Promise<RunningCore> {
  adapter = new FakeAdapter();
  core = await startCore({
    home,
    version: '1.2.3',
    port: 0,
    cliEntry: '/app/cli/main.js',
    adapters: [adapter],
    fetch: offline,
    ...options,
  });
  return core;
}

/**
 * Place a plugin that includes one plugin profile type in the user plugin
 * folder. The code is located in the `package/` directory.
 */
async function addPlugin(): Promise<void> {
  const dir = join(home, 'plugins', 'demo', 'package');
  await mkdir(dir, { recursive: true });
  await writeFile(
    join(dir, 'package.json'),
    JSON.stringify({
      name: 'demo',
      type: 'module',
      main: 'index.js',
      yesChef: { apiVersion: 1, name: 'demo' },
    }),
  );
  await writeFile(
    join(dir, 'index.js'),
    `export default {
  profiles: {
    bot: {
      name: 'Bot',
      schema: {
        type: 'object',
        properties: { token: { type: 'string', format: 'password' } },
        required: ['token'],
      },
    },
  },
};
`,
  );
}

function api(path: string, body?: unknown): Promise<Response> {
  return fetch(`${core!.url}${path}`, {
    method: body === undefined ? 'GET' : 'POST',
    ...(body === undefined
      ? {}
      : {
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(body),
        }),
  });
}

async function createTask(): Promise<TaskRecord> {
  const saved = await api('/api/workflows', {
    id: 'w',
    definition: workflow([agentNode('n1')]),
  });
  expect(saved.status).toBe(200);
  const created = await api('/api/workflows/w/tasks', {
    trigger: 'manual',
    input: 'Hello',
  });
  expect(created.status).toBe(200);
  await core!.engine.idle();
  return (await created.json()) as TaskRecord;
}

describe('startCore', () => {
  it('listens to API on a random port', async () => {
    await open();
    expect(core!.url).toBe(`http://127.0.0.1:${core!.port}`);
    const response = await api('/api/health');
    expect(await response.json()).toEqual({
      ok: true,
      name: 'yes-chef',
      port: core!.port,
      version: '1.2.3',
    });
  });

  it('sends an available update to the UI stream and the desktop once each', async () => {
    const response = Promise.withResolvers<Response>();
    const osNotify = vi.fn();
    const { engine } = await open({ fetch: () => response.promise, osNotify });
    const listener = vi.fn();
    const unsubscribe = engine.subscribe(listener);
    response.resolve(Response.json({ tag_name: 'v1.3.0' }));
    await engine.system.update();
    await engine.system.update();
    const notification = { kind: 'update', version: '1.3.0' };
    expect(osNotify.mock.calls).toEqual([[notification]]);
    expect(listener.mock.calls).toEqual([
      [{ type: 'notification', notification }],
    ]);
    unsubscribe();
  });

  it('creates a yes-chef executable in the data folder', async () => {
    await open({ nodePath: '/app/node' });
    const sh = await readFile(join(home, 'bin', 'yes-chef'), 'utf8');
    expect(sh).toContain('"/app/node" "/app/cli/main.js"');
  });

  it('completes when it receives API address and CLI path from PATH', async () => {
    await open();
    const task = await createTask();

    const run = adapter.last;
    expect(run.options.env[API_URL_ENV]).toBe(core!.url);
    const pathKey = Object.keys(run.options.env).find(
      (key) => key.toUpperCase() === 'PATH',
    )!;
    expect(run.options.env[pathKey]!.split(delimiter)[0]).toBe(
      join(home, 'bin'),
    );

    const declared = await api(`/api/runs/${run.runId}/done`, {
      result: 'Done',
    });
    expect(await declared.json()).toEqual({ ok: true });
    run.tryStop();
    await core!.engine.idle();

    const detail = (await (
      await api(`/api/tasks/${task.id}`)
    ).json()) as TaskDetail;
    expect(detail.task).toMatchObject({ status: 'finished', reason: 'done' });
    expect(detail.results['n1']).toEqual({ name: 'n1 node', result: 'Done' });
  });

  it('changes the task title node of the default plugin as the first node and updates the title', async () => {
    await open();
    const saved = await api('/api/workflows', {
      id: 'w',
      definition: workflow(
        [
          pluginNode('title', 'chef-core/set-title', {
            inputs: { title: { template: '{{input.issue}} task' } },
          }),
          agentNode('n1', {
            prompt: { template: 'Title: {{$task.title}}' },
          }),
        ],
        {
          name: 'Development',
          input: {
            type: 'object',
            properties: { issue: { type: 'string' } },
            required: ['issue'],
          },
        },
      ),
    });
    expect(saved.status).toBe(200);
    const created = await api('/api/workflows/w/tasks', {
      trigger: 'manual',
      input: { issue: 'PROJ-7' },
    });
    const task = (await created.json()) as TaskRecord;
    await core!.engine.idle();

    const detail = (await (
      await api(`/api/tasks/${task.id}`)
    ).json()) as TaskDetail;
    expect(detail.task).toMatchObject({
      title: 'PROJ-7 task',
      status: 'running',
      current: { node: 'n1' },
    });
    expect(adapter.last.sent[0]).toContain('Title: PROJ-7 task');
    const events = (await (
      await api(`/api/tasks/${task.id}/events`)
    ).json()) as TaskEvent[];
    expect(events.find((event) => event.kind === 'title')).toMatchObject({
      title: 'PROJ-7 task',
      previous: expect.stringMatching(
        /^Development \d{4}-\d{2}-\d{2} \d{2}:\d{2}$/,
      ),
      node: 'title',
    });
  });

  it('validates the definition in reality and rejects saving for incorrect workflows', async () => {
    await open();
    const definition = workflow([agentNode('n1')], {
      edges: [{ from: 'n1', to: 'missing-node' }],
    });
    const response = await api('/api/workflows', { id: 'w', definition });
    expect(response.status).toBe(422);
    const body = (await response.json()) as ApiError;
    expect(body.error.issues?.map((issue) => issue.code)).toContain(
      'edge-unknown-node',
    );
  });

  it('actually verifies the cron expression of a cron trigger', async () => {
    await open();
    const definition = workflow([agentNode('n1')], {
      triggers: [{ id: 'c', on: 'cron', cron: 'not a cron expression' }],
    });
    const response = await api('/api/workflows/validate', { definition });
    const body = (await response.json()) as { errors: { code: string }[] };
    expect(body.errors.map((issue) => issue.code)).toEqual(['cron']);
  });

  it('creates a user plugin folder when starting and loads the default plugin', async () => {
    await open();
    expect((await stat(join(home, 'plugins'))).isDirectory()).toBe(true);
    expect(await (await api('/api/plugins/folder')).json()).toEqual({
      path: join(home, 'plugins'),
    });
    const plugins = (await (await api('/api/plugins')).json()) as PluginInfo[];
    expect(plugins[0]).toMatchObject({
      id: 'chef-core',
      builtin: true,
      icon: true,
      nodes: [
        expect.objectContaining({ use: 'chef-core/notify' }),
        expect.objectContaining({ use: 'chef-core/set-title' }),
        expect.objectContaining({ use: 'chef-core/wait' }),
        expect.objectContaining({ use: 'chef-core/write-file' }),
      ],
      sources: [expect.objectContaining({ use: 'chef-core/files' })],
    });
  });

  it('loads only the user plugin when passing null to the default plugin folder', async () => {
    await open({ builtinPluginsDir: null });
    expect(await (await api('/api/plugins')).json()).toEqual([]);
  });

  it('keeps the list with reason when a plugin cannot be read and is enabled', async () => {
    const code = join(home, 'plugins', 'broken', 'package');
    await mkdir(code, { recursive: true });
    await writeFile(join(code, 'package.json'), '{');
    await open();
    const plugins = (await (await api('/api/plugins')).json()) as PluginInfo[];
    expect(plugins.find((plugin) => plugin.id === 'broken')).toMatchObject({
      error: {
        code: 'PLUGIN_LOAD_FAILED',
        message: expect.any(String),
        params: { plugin: 'broken' },
      },
      nodes: [],
    });
  });

  it('keeps plugin profile stored in a sealed box at profiles/{plugin profile id}.json and persists on restart', async () => {
    await addPlugin();
    const box = {
      secure: true,
      encrypt: (text: string) =>
        `sealed:${Buffer.from(text).toString('base64')}`,
      decrypt: (sealed: string) =>
        Buffer.from(sealed.slice('sealed:'.length), 'base64').toString(),
    };
    await open({ secretBox: box });
    const created = await api('/api/profiles', {
      plugin: 'demo',
      type: 'bot',
      name: 'Team bot',
      values: { token: 's3cret-token' },
    });
    expect(created.status).toBe(200);
    const profile = (await created.json()) as ProfileInfo;
    expect(profile).toMatchObject({
      id: expect.stringMatching(/^profile_[0-9a-z]{8}$/),
      plugin: 'demo',
      name: 'Team bot',
      secrets: ['token'],
    });
    const file = await readFile(
      join(home, 'plugins', 'demo', 'profiles', `${profile.id}.json`),
      'utf8',
    );
    expect(file).not.toContain('s3cret-token');
    expect(file).toContain('sealed:');
    expect(JSON.parse(file)).not.toHaveProperty('id');

    await core!.close();
    await open({ secretBox: box });
    expect(await (await api('/api/profiles')).json()).toEqual([profile]);
  });

  it('runs task in workspace within tasks/{task id}/ of workflow folder', async () => {
    await open();
    const task = await createTask();
    expect(task.id).toMatch(/^task_[0-9a-z]{8}$/);
    expect(adapter.last.runId).toMatch(/^run_[0-9a-z]{12}$/);
    const dir = join(home, 'workflows', 'w', 'tasks', task.id);
    expect(adapter.last.options.cwd).toBe(join(dir, 'workspace'));
    await core!.engine.idle();
    expect((await readdir(dir)).sort()).toEqual([
      'events.jsonl',
      'plan.json',
      'task.json',
      'workspace',
    ]);
    const saved = JSON.parse(
      await readFile(join(dir, 'task.json'), 'utf8'),
    ) as Record<string, unknown>;
    expect(saved).not.toHaveProperty('id');
    expect(saved).not.toHaveProperty('workflow');
    // Do not create the old-style folders (tasks/, workspaces/, cache/, plugin-data/).
    expect((await readdir(home)).sort()).toEqual([
      'bin',
      'plugins',
      'workflows',
    ]);
  });

  it('keeps shared files when workflow deletion is rejected and removes tasks and shared folder on deletion', async () => {
    await open();
    const task = await createTask();
    const shared = join(home, 'workflows', 'w', 'shared', 'guide.md');
    await writeFile(shared, 'Baseline');
    const send = (method: string, path: string) =>
      fetch(`${core!.url}${path}`, { method });

    // Reject if a task is currently running.
    const refused = await send('DELETE', '/api/workflows/w');
    expect(refused.status).toBe(409);
    expect(((await refused.json()) as ApiError).error.code).toBe('CONFLICT');
    expect(await readFile(shared, 'utf8')).toBe('Baseline');
    expect((await stat(join(home, 'workflows', 'w'))).isDirectory()).toBe(true);

    expect((await send('POST', `/api/tasks/${task.id}/interrupt`)).status).toBe(
      200,
    );
    await core!.engine.idle();
    expect((await send('DELETE', '/api/workflows/w')).status).toBe(204);
    expect(await readdir(join(home, 'workflows'))).toEqual([]);
    expect((await send('GET', `/api/tasks/${task.id}`)).status).toBe(404);
  });

  it('keeps diagnostics in task, event and run history across language changes and restarts', async () => {
    const first = await open();
    await first.engine.updateConfig({ language: 'ko' });
    const task = await createTask();
    const run = adapter.last.runId;
    adapter.last.turnFailed('Quota {detail}');
    await first.engine.idle();
    const error = {
      code: 'TURN_FAILED',
      message: 'The agent could not finish. Quota {detail}',
      params: { detail: 'Quota {detail}' },
    };
    const path = '/api/tasks/' + task.id;
    const get = async () => (await (await api(path)).json()) as TaskDetail;
    expect((await get()).task.error).toEqual(error);
    await first.engine.updateConfig({ language: 'en' });
    await first.close();
    const second = await open();
    expect((await get()).task.error).toEqual(error);
    await second.engine.rerun(task.id);
    await second.engine.idle();
    await second.close();
    await open();
    const detail = await get();
    expect(detail.runs.find((record) => record.run === run)).toMatchObject({
      status: 'failed',
      error,
    });
    const events = (await (await api(path + '/events')).json()) as TaskEvent[];
    for (const kind of ['turn-end', 'status', 'node-end']) {
      expect(events).toContainEqual(
        expect.objectContaining({ kind, run, error }),
      );
    }
  });

  it('does not prompt on close and retains task when reopened in the same data folder', async () => {
    await open();
    const task = await createTask();
    const url = core!.url;
    await core!.close();
    await expect(fetch(`${url}/api/health`)).rejects.toThrow();

    await open();
    const detail = (await (
      await api(`/api/tasks/${task.id}`)
    ).json()) as TaskDetail;
    // Stays in a stopped state because it was terminated during execution.
    expect(detail.task).toMatchObject({
      status: 'stopped',
      reason: 'interrupted',
    });
  });

  it('keeps saved stores while the runtime override is active and restores them on restart', async () => {
    const id = createHash('sha256')
      .update('https://example.org/team')
      .digest('hex');
    const team = {
      name: 'Team',
      url: 'https://example.org/team.git',
    };
    await writeFile(
      join(home, 'config.json'),
      JSON.stringify({ pluginMarkets: [team] }),
    );
    try {
      vi.stubEnv('YES_CHEF_PLUGIN_MARKETS', '[]');
      const first = await open();
      expect(await (await api('/api/plugin-markets')).json()).toEqual([]);
      expect(await (await api('/api/plugin-market-settings')).json()).toEqual({
        defaults: [],
        custom: null,
      });
      const change = { action: 'remove', id };
      expect((await api('/api/plugin-markets/change', change)).status).toBe(
        409,
      );
      await first.engine.updateConfig({ theme: 'light' });
      await first.close();
      vi.stubEnv(
        'YES_CHEF_PLUGIN_MARKETS',
        JSON.stringify([{ ...team, id: 'official' }]),
      );
      const managed = await open();
      expect(managed.engine.listMarkets()).toEqual([{ ...team, id }]);
      await managed.close();
      vi.stubEnv('YES_CHEF_PLUGIN_MARKETS', undefined);
      const second = await open();
      expect(second.engine.marketSettings().custom).toEqual([{ ...team, id }]);
      expect(second.engine.listMarkets()).toContainEqual({ ...team, id });
      expect(second.engine.listMarkets()[0]?.id).toBe('official');
      for (const invalid of [
        { action: 'add', ...team, id: 'official' },
        { action: 'add', ...team, reconnect: 'other' },
        {
          action: 'rename',
          id,
          name: 'New',
          url: 'https://example.org/other.git',
        },
      ])
        expect((await api('/api/plugin-markets/change', invalid)).status).toBe(
          400,
        );
      expect((await api('/api/plugin-markets/change', change)).status).toBe(
        204,
      );
      expect(second.engine.marketSettings().custom).toEqual([]);
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it('uses configured port from settings if port is not specified', async () => {
    const first = await open();
    const taken = first.port;
    await first.close();

    const config = await createConfigStore(join(home, 'config.json'));
    await config.update({ port: taken });

    await open({ port: undefined });
    expect(core!.port).toBe(taken);
  });

  it('cannot start if file is missing at the path passed to A2UI base component catalog', async () => {
    await expect(
      open({ a2uiBasicCatalog: join(home, 'missing-catalog.json') }),
    ).rejects.toThrow('missing-catalog.json');
  });

  it('cannot start if port is in use by another program', async () => {
    const first = await open();
    const other = await mkdtemp(join(tmpdir(), 'yes-chef-core-'));
    try {
      await expect(
        startCore({
          home: other,
          version: '1.2.3',
          port: first.port,
          cliEntry: '/app/cli/main.js',
          adapters: [new FakeAdapter()],
          fetch: offline,
        }),
      ).rejects.toThrow(String(first.port));
    } finally {
      await rm(other, { recursive: true, force: true });
    }
  });
});

describe('returns an extension path independent of built-in implementation', () => {
  it('runs user plugins and new adapters together in a standard workflow', async () => {
    const dir = join(home, 'plugins', 'sample', 'package');
    await mkdir(dir, { recursive: true });
    await writeFile(
      join(dir, 'package.json'),
      JSON.stringify({
        name: 'sample',
        type: 'module',
        main: 'index.js',
        yesChef: { apiVersion: 1, name: '%plugin%' },
      }),
    );
    await writeFile(
      join(dir, 'package.nls.json'),
      JSON.stringify({ plugin: 'Sample', node: 'Get data' }),
    );
    await writeFile(
      join(dir, 'package.nls.ko.json'),
      JSON.stringify({ node: 'Read data' }),
    );
    await writeFile(
      join(dir, 'index.js'),
      `export default {
       nodes: { read: {
         name: '%node%',
         output: { type: 'object', properties: { value: { type:'string', title: '%node%', const: '%node%' } } },
         execute: async () => ({ value: '%node%' }),
       }},
    };`,
    );
    const first = new FakeAdapter({
      id: 'local',
      models: new Error('offline'),
    });
    const next = new FakeAdapter({
      id: 'other',
      supports: { stopHook: false, compact: false },
      models: [{ id: 'small', label: 'Small' }],
      permissionModes: [{ id: 'sandbox', label: 'Sandbox' }],
    });
    const { engine, url } = await open({ adapters: [first, next] });
    expect(await (await api('/api/agents')).json()).toMatchObject([
      {
        id: 'local',
        error: {
          code: 'AGENT_DISCOVERY',
          message: 'offline',
          params: { agent: 'local' },
        },
        models: [],
      },
      {
        id: 'other',
        supports: { compact: false, stopHook: false },
        models: next.modelList,
        permissionModes: next.modes,
      },
    ]);

    async function node(query = '') {
      const plugins = (await (
        await api('/api/plugins' + query)
      ).json()) as PluginInfo[];
      const sample = plugins.find((p) => p.id === 'sample')!;
      expect(sample.name).toBe('Sample');
      expect(sample.nodes[0]).not.toHaveProperty('execute');
      return sample.nodes[0];
    }
    expect(await node()).toMatchObject({ title: 'Get data' });
    expect(await node('?language=ko')).toMatchObject({
      title: 'Read data',
      output: {
        properties: { value: { title: 'Read data', const: '%node%' } },
      },
    });
    const settings = await fetch(`${url}/api/config`, {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        language: 'en',
        theme: 'cobalt',
      }),
    });
    expect(await settings.json()).toMatchObject({
      language: 'en',
      theme: 'cobalt',
    });
    expect(await node()).toMatchObject({ title: 'Get data' });
    const saved = await api('/api/workflows', {
      id: 'mixed',
      definition: workflow([
        pluginNode('read', 'sample/read'),
        agentNode('act', {
          agent: 'other',
          model: 'small',
          permission: 'sandbox',
        }),
      ]),
    });
    expect(saved.status).toBe(200);
    const created = await api('/api/workflows/mixed/tasks', {
      trigger: 'manual',
      input: 'hello',
    });
    const task = (await created.json()) as TaskRecord;
    await engine.idle();
    expect(first.runs).toHaveLength(0);
    expect(next.last.options).toMatchObject({
      model: 'small',
      permissionMode: 'sandbox',
    });
    next.last.turnEnd();
    await engine.idle();
    expect(next.last.sent).toHaveLength(2);
    const done = await api(`/api/runs/${next.last.runId}/done`, {
      result: 'ok',
    });
    expect(done.status).toBe(200);
    next.last.turnEnd();
    await engine.idle();
    expect(await (await api(`/api/tasks/${task.id}`)).json()).toMatchObject({
      task: { status: 'finished', reason: 'done' },
      results: { read: { result: { value: '%node%' } }, act: { result: 'ok' } },
    });
  });

  it('host can fetch built-in adapter and add new implementation', async () => {
    const cli = { cliEntry: '/app/cli/main.js' };
    const defaults = createBuiltinAdapters(cli);
    const other = new FakeAdapter({ id: 'extra' });
    // Checks only the registered list and availability, without calling the installed CLI.
    for (const agent of defaults) agent.models = async () => [];
    const { engine } = await open({ adapters: [...defaults, other] });
    expect(await engine.listAgents()).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: 'claude' }),
        expect.objectContaining({ id: 'codex', status: 'no-models' }),
        expect.objectContaining({ id: 'extra' }),
      ]),
    );
    expect(createBuiltinAdapters(cli)[0]).not.toBe(defaults[0]);
  });

  it('rejects registration of different implementations with same ID before API start', async () => {
    await expect(
      open({
        adapters: [
          new FakeAdapter({ id: 'same' }),
          new FakeAdapter({ id: 'same' }),
        ],
      }),
    ).rejects.toThrow(/agent ID.*same/);
  });
});
