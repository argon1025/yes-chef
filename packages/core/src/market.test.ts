import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createConfigStore } from './config/config-store.js';
import { createEngine } from './engine/engine.js';
import type { Engine } from './engine/ports.js';
import {
  createTestEngine,
  type TestEngine,
} from './test-support/test-engine.js';
import { pluginNode, workflow } from './test-support/workflows.js';
import { configuredMarkets, repositoryId } from './plugins/market-config.js';
import { createPluginRepo } from './plugins/repo.js';

const code = `export default {
  nodes: {
    echo: { name:'Message', input:{type:'object',properties:{msg:{type:'string'}}},output:{type:'string'},execute(){return 'v1'} },
    ask: {name:'question',execute(){return {id:123}},poll(){return {done:false}}}
  },
  sources: {items:{name:'List',params:{type:'object'},output:{type:'string'},items(){return []}}},
  profiles: {bot:{name:'Bot',schema:{type:'object',properties:{token:{type:'string',format:'password'}}}}}
}`;
const text = { en: 'Demo', ko: 'demo' };
const id = 'demo';
const target = { market: 'official', id, version: '1.0.0' };
const remove = { ...target, action: 'remove' } as const;
let engine: Engine;
let t: TestEngine;
let root: string;
let local: string;
function git(...args: string[]) {
  return execFileSync(
    'git',
    [
      '-c',
      'user.name=Tester',
      '-c',
      'user.email=test@example.org',
      '-c',
      'commit.gpgsign=false',
      ...args,
    ],
    { cwd: root, encoding: 'utf8' },
  ).trim();
}

async function publish(version: string, js = code, corrupt = false) {
  const files = {
    'package.json': JSON.stringify({
      name: 'yes-chef-plugin-demo',
      version,
      type: 'module',
      main: 'index.js',
      yesChef: { name: 'Demo', icon: 'icon.svg', apiVersion: 1 },
    }),
    'index.js': js,
    'icon.svg': '<svg/>',
    'package.nls.json': '{}',
    'package.nls.ko.json': '{}',
  };
  const hashes: Record<string, string> = {};
  for (const [file, bytes] of Object.entries(files)) {
    await writeFile(join(root, 'plugins', id, file), bytes);
    hashes[file] = createHash('sha256').update(bytes).digest('hex');
  }
  if (corrupt) hashes['index.js'] = '0'.repeat(64);
  const entry = {
    id,
    version,
    apiVersion: 1,
    name: text,
    description: text,
    icon: Buffer.from('<svg/>').toString('base64'),
    files: hashes,
  };
  await writeFile(
    join(root, 'index.json'),
    JSON.stringify({ version: 1, plugins: [entry] }),
  );
  git('add', 'index.json', 'plugins');
  git('commit', '-qm', version);
  return git('rev-parse', 'HEAD');
}

beforeEach(async () => {
  t = await createTestEngine({ start: false });
  root = join(t.home, 'market');
  local = join(t.paths.plugins, id);
  await mkdir(join(root, 'plugins', id), { recursive: true });
  git('init', '-q');
  const plugins = createPluginRepo({
    builtinDir: null,
    userDir: t.paths.plugins,
    marketStore: (await createConfigStore(t.paths.config)).markets,
    log: () => {},
    markets: ['official', 'office'].map((key) => ({
      id: key,
      name: key,
      url: pathToFileURL(root).href,
    })),
  });
  await plugins.load();
  engine = createEngine({ ...t.deps, plugins });
  await engine.start();
});
afterEach(async () => {
  vi.unstubAllEnvs();
  await engine.stop();
  await t.cleanup();
});

async function install() {
  const revision = await publish('1.0.0');
  return engine.changePlugin({ ...target, action: 'install', revision });
}

it('runs only for selected version and blocks source change and reinstallation', async () => {
  const revision = await publish('1.0.0');
  expect(await engine.browseMarket('official')).toMatchObject({
    revision,
    plugins: [{ id, supported: true, version: target.version }],
  });
  expect(engine.listPlugins()).toEqual([]);
  const request = { ...target, action: 'install', revision } as const;
  const results = await Promise.allSettled([
    engine.changePlugin(request),
    engine.changePlugin(request),
  ]);
  expect(results.map((r) => r.status)).toEqual(['fulfilled', 'rejected']);
  expect(await engine.getPluginIcon(id)).toMatchObject({
    type: 'image/svg+xml',
  });
  expect(await engine.reloadPlugins()).toMatchObject([
    { ...target, builtin: false },
  ]);
  await expect(
    engine.changePlugin({
      ...request,
      action: 'update',
      market: 'office',
      version: '1.0.1',
    }),
  ).rejects.toThrow('source');
  await expect(
    engine.changePlugin({ ...request, action: 'update' }),
  ).rejects.toThrow('newer version');
  await expect(
    engine.changePlugin({ ...remove, market: 'office' }),
  ).rejects.toThrow('source');
  await expect(
    engine.changePlugin({ ...remove, id: '../demo' }),
  ).rejects.toThrow();
  await expect(
    engine.changePlugin({ ...request, id: 'chef-core' }),
  ).rejects.toThrow();
});

it('keeps node and list source from deletion and immediately runs a new version of the same spec', async () => {
  await install();
  await engine.createWorkflow('w', workflow([pluginNode('n', 'demo/echo')]));
  await engine.createWorkflow(
    's',
    workflow([pluginNode('n', 'other/echo')], {
      triggers: [{ id: 't', on: 'manual', from: { use: 'demo/items' } }],
    }),
  );
  const blocked = engine.changePlugin(remove);
  await expect(blocked).rejects.toThrow('demo/echo');
  await expect(blocked).rejects.toThrow('demo/items');
  const version = '1.10.0';
  const revision = await publish(
    version,
    code
      .replace("'v1'", "'v2'")
      .replace('echo:', 'extra:{name:"Extra",execute(){}},echo:'),
  );
  expect((await engine.browseMarket('official')).plugins[0]?.version).toBe(
    version,
  );
  await engine.changePlugin({ ...target, action: 'update', version, revision });
  const task = await engine.createTask('w', { trigger: 'manual' });
  await engine.idle();
  expect(engine.getTask(task.id).runs[0]?.result).toBe('v2');
  await engine.deleteWorkflow('w');
  await expect(engine.changePlugin({ ...remove, version })).rejects.toThrow(
    'demo/items',
  );
  await engine.deleteWorkflow('s');
  expect(await engine.changePlugin({ ...remove, version })).toEqual([]);
});

it('retains the original version on spec changes, load errors, index mismatches, or commit changes after query', async () => {
  await install();
  await engine.createWorkflow(
    'w',
    workflow([pluginNode('n', 'demo/echo')], {
      triggers: [{ id: 't', on: 'manual', from: { use: 'demo/items' } }],
    }),
  );
  const profile = await engine.createProfile({
    plugin: id,
    type: 'bot',
    name: 'Personal bot',
    values: { token: 'test-secret' },
  });
  const path = join(local, 'profiles', profile.id + '.json');
  const data = await readFile(path, 'utf8');
  await writeFile(join(local, 'store.json'), '{"offset":5}');
  const update = { ...target, action: 'update', version: '2.0.0' } as const;
  for (const [candidate, reason] of [
    [code.replace('msg:', 'body:'), 'demo/echo'],
    [
      code.replace("output:{type:'string'}", "output:{type:'number'}"),
      'demo/echo',
    ],
    [code.replace('echo:', 'echoV2:'), 'demo/echo'],
    [
      code.replace('params:', "params:{type:'object',required:['key']},old:"),
      'demo/items',
    ],
    [code.replace('items:{', 'list:{'), 'demo/items'],
    [code.replace("format:'password'", "format:'email'"), 'Personal bot'],
    ['export default null', 'object'],
  ] as const) {
    const revision = await publish(update.version, candidate);
    await expect(engine.changePlugin({ ...update, revision })).rejects.toThrow(
      reason,
    );
    expect((await engine.reloadPlugins())[0]?.version).toBe('1.0.0');
  }
  const revision = await publish(update.version, code, true);
  await expect(engine.changePlugin({ ...update, revision })).rejects.toThrow(
    'index',
  );
  await publish('2.1.0');
  await expect(engine.changePlugin({ ...update, revision })).rejects.toThrow(
    'Refresh',
  );
  expect(await readFile(join(local, 'package/index.js'), 'utf8')).toBe(code);
  await engine.deleteWorkflow('w');
  await engine.changePlugin(remove);
  expect(await readFile(path, 'utf8')).toBe(data);
  expect(await readFile(join(local, 'store.json'), 'utf8')).toBe(
    '{"offset":5}',
  );
  expect(await engine.reloadPlugins()).toEqual([]);
}, 30000);

it('maintains code for response waiting and resuming after interruption even when workflow is edited', async () => {
  await install();
  await engine.createWorkflow('w', workflow([pluginNode('n', 'demo/ask')]));
  const task = await engine.createTask('w', { trigger: 'manual' });
  await engine.idle();
  await engine.updateWorkflow('w', workflow([pluginNode('n', 'other/echo')]));
  const version = '1.0.1';
  const revision = await publish(version);
  await expect(
    engine.changePlugin({ ...target, version, revision, action: 'update' }),
  ).rejects.toThrow('response');
  await engine.interrupt(task.id);
  await expect(engine.changePlugin(remove)).rejects.toThrow('response');
  await engine.close(task.id);
  await engine.changePlugin(remove);
});

it('recovers interrupted replacements without overwriting manually installed folders', async () => {
  await install();
  await rename(join(local, 'package'), join(local, '.yes-chef-previous'));
  expect(await engine.reloadPlugins()).toMatchObject([target]);
  await rm(join(local, 'package/.yes-chef-market'));
  await engine.reloadPlugins();
  await expect(
    engine.changePlugin({
      ...target,
      action: 'update',
      revision: 'opaque',
      version: '1.0.1',
    }),
  ).rejects.toThrow('source');
  await expect(engine.changePlugin(remove)).rejects.toThrow();
  expect(await readFile(join(local, 'package/index.js'), 'utf8')).toBe(code);
});

const team = { name: 'Team', url: 'https://example.test/team.git' };
it('reserves the built-in ID and derives all other identities from the normalized URL', () => {
  const defaults = [{ ...team, id: 'official' }];
  const alias = {
    name: 'Alias',
    id: 'alias',
    url: 'https://EXAMPLE.test:443/team.git/',
  };
  expect(configuredMarkets(defaults, JSON.stringify([alias]))[0]?.id).toBe(
    'official',
  );
  expect(configuredMarkets([], JSON.stringify(defaults))[0]?.id).toBe(
    repositoryId(team.url),
  );
  expect(repositoryId('https://example.test/team')).toBe(
    repositoryId(alias.url),
  );
  expect(repositoryId('https://example.test/Team')).not.toBe(
    repositoryId(alias.url),
  );
  expect(() =>
    configuredMarkets(defaults, JSON.stringify([...defaults, alias])),
  ).toThrow('YES_CHEF_PLUGIN_MARKETS');
});

function localMarket(url = team.url) {
  vi.stubEnv('GIT_CONFIG_COUNT', '1');
  vi.stubEnv(
    'GIT_CONFIG_KEY_0',
    'url.' + pathToFileURL(root).href + '.insteadOf',
  );
  vi.stubEnv('GIT_CONFIG_VALUE_0', url);
}

it('validates the index before saving, serializes duplicate registrations and keeps the ID on edits', async () => {
  localMarket();
  const add = { action: 'add', ...team } as const;
  const events: string[] = [];
  engine.subscribe((e) => events.push(e.type));
  await writeFile(join(root, 'index.json'), '{}');
  git('add', 'index.json');
  git('commit', '-qm', 'invalid');
  await expect(engine.changeMarket(add)).rejects.toThrow('index.json');
  expect(engine.marketSettings().custom).toEqual([]);
  expect(events).toEqual([]);
  await publish('1.0.0');
  const attempts = await Promise.allSettled([
    engine.changeMarket(add),
    engine.changeMarket(add),
  ]);
  expect(attempts.map((a) => a.status)).toEqual(['fulfilled', 'rejected']);
  expect(events).toEqual(['markets']);
  const source = engine.marketSettings().custom![0]!;
  expect(source.id).toBe(
    createHash('sha256').update('https://example.test/team').digest('hex'),
  );
  expect(engine.listMarkets().map((m) => m.id)).toEqual([
    'official',
    'office',
    source.id,
  ]);
  expect((await engine.browseMarket(source.id)).plugins[0]?.id).toBe(id);
  await engine.changeMarket({
    action: 'rename',
    id: source.id,
    name: 'Renamed',
  });
  expect(engine.listMarkets().at(-1)).toEqual({ ...source, name: 'Renamed' });
  expect((await createConfigStore(t.paths.config)).markets.get()).toEqual([
    { ...team, name: 'Renamed' },
  ]);
  await expect(
    engine.changeMarket({ ...add, url: 'https://EXAMPLE.test/team/' }),
  ).rejects.toThrow('already registered');
  await expect(
    engine.changeMarket({ action: 'remove', id: 'official' }),
  ).rejects.toThrow('cannot be changed');
  await expect(
    engine.changeMarket({ action: 'rename', id: 'official', name: 'Other' }),
  ).rejects.toThrow('cannot be changed');
  expect(engine.listPlugins()).toEqual([]);
});

it('keeps installed code usable and restores updates only for the same repository', async () => {
  localMarket();
  const revision = await publish(target.version);
  await engine.changeMarket({ action: 'add', ...team });
  const market = engine.listMarkets().at(-1)!.id;
  await engine.changePlugin({ ...target, market, action: 'install', revision });
  expect(await readFile(join(local, 'package/.yes-chef-market'), 'utf8')).toBe(
    market,
  );
  await engine.createWorkflow(
    'check',
    workflow([pluginNode('n', 'demo/echo')]),
  );
  await engine.changeMarket({ action: 'remove', id: market });
  await expect(engine.browseMarket(market)).rejects.toThrow('not configured');
  await engine.reloadPlugins();
  const task = await engine.createTask('check', { trigger: 'manual' });
  await engine.idle();
  expect(engine.getTask(task.id).runs[0]?.result).toBe('v1');
  const version = '1.1.0';
  const update = {
    action: 'update',
    id,
    version,
    revision: await publish(version),
  } as const;
  const other = 'https://example.test/Team.git';
  localMarket(other);
  await engine.changeMarket({ action: 'add', name: team.name, url: other });
  const different = engine.listMarkets().at(-1)!.id;
  expect(different).not.toBe(market);
  await expect(
    engine.changePlugin({ ...update, market: different }),
  ).rejects.toThrow('source');
  const alias = 'https://example.test/team/';
  localMarket(alias);
  await engine.changeMarket({ action: 'add', name: 'New name', url: alias });
  expect(engine.listMarkets().at(-1)?.id).toBe(market);
  await engine.changePlugin({ ...update, market });
  expect(engine.listPlugins()).toMatchObject([{ market, id, version }]);
}, 30000);

it.each([
  'bad',
  'file:///tmp/repo',
  'git@example.org:repo',
  'http://example.org/team',
  'https://token@example.org/team',
  'https://example.org/team?token=secret',
  'https://example.org/team#fragment',
])('rejects invalid repository URL %s without echoing input', async (url) => {
  await expect(
    engine.changeMarket({ action: 'add', name: 'Team', url }),
  ).rejects.toMatchObject({
    message: expect.not.stringContaining(url),
    diagnostic: { code: 'market-invalid', message: expect.any(String) },
  });
  expect(engine.marketSettings().custom).toEqual([]);
});
