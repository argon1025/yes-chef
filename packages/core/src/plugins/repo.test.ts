import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { memoryStore } from '../test-support/fakes.js';
import { createPluginRepo, defaultBuiltinDir } from './repo.js';
import type { PluginRepo } from './types.js';

let root: string;
/** Folder containing built-in plugins in the app */
let builtinDir: string;
/** `{data folder}/plugins` */
let userDir: string;
/** Text left by the repository */
let logs: string[];

beforeEach(async () => {
  root = await mkdtemp(path.join(tmpdir(), 'yes-chef-plugins-'));
  builtinDir = path.join(root, 'builtin');
  userDir = path.join(root, 'user');
  logs = [];
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

function repoOf(options: { builtin?: boolean } = {}): PluginRepo {
  return createPluginRepo({
    builtinDir: options.builtin === false ? null : builtinDir,
    userDir,
    log: (message) => logs.push(message),
  });
}

async function loaded(options?: { builtin?: boolean }): Promise<PluginRepo> {
  const repo = repoOf(options);
  await repo.load();
  return repo;
}

const manifest = (yesChef: Record<string, unknown> = {}) => ({
  name: 'yes-chef-plugin-test',
  version: '1.0.0',
  type: 'module',
  main: 'index.js',
  yesChef: { apiVersion: 1, ...yesChef },
});

/** A module that outputs one node (`echo`) and one data source (`list`) */
const MODULE = `
export default {
  nodes: {
    echo: {
      name: 'Echo',
      input: { type: 'object', properties: { text: { type: 'string' } } },
      async execute({ input }) { return input; },
    },
  },
  sources: {
    list: { name: 'List', async items() { return [{ id: 1, data: null }]; } },
  },
};
`;

/**
 * Generates plugin code and returns the code folder. For user plugin folder
 * (`userDir`), it writes to `{id}/package/`. For other folders (e.g., built-in
 * plugin folder), it writes to `{id}/`. If `manifest` is null, it omits
 * package.json and writes the text as-is.
 */
async function writePlugin(
  base: string,
  id: string,
  options: {
    manifest?: unknown;
    files?: Record<string, string>;
  } = {},
): Promise<string> {
  const dir =
    base === userDir ? path.join(base, id, 'package') : path.join(base, id);
  await mkdir(dir, { recursive: true });
  const content =
    options.manifest === undefined ? manifest() : options.manifest;
  if (content !== null) {
    await writeFile(
      path.join(dir, 'package.json'),
      typeof content === 'string' ? content : JSON.stringify(content),
    );
  }
  for (const [name, text] of Object.entries(
    options.files ?? { 'index.js': MODULE },
  )) {
    await mkdir(path.dirname(path.join(dir, name)), { recursive: true });
    await writeFile(path.join(dir, name), text);
  }
  return dir;
}

/** Reason why a plugin could not be read */
async function errorOf(id: string): Promise<string | undefined> {
  return (await loaded()).get(id)?.error;
}

describe('createPluginRepo: load', () => {
  it('returns empty list when folder does not exist', async () => {
    expect((await loaded()).list()).toEqual([]);
  });

  it('keeps empty list before load', async () => {
    await writePlugin(userDir, 'test');

    expect(repoOf().list()).toEqual([]);
  });

  it('reads metadata and module definition from package.json', async () => {
    await writePlugin(userDir, 'telegram', {
      manifest: {
        ...manifest({
          name: 'Telegram',
          description: 'Bot',
          icon: 'icon.svg',
        }),
        author: { name: 'Alex Hong' },
        homepage: 'https://example.com',
        license: 'MIT',
      },
      files: { 'index.js': MODULE, 'icon.svg': '<svg/>' },
    });

    const repo = await loaded();
    const plugin = repo.get('telegram');
    expect(plugin).not.toHaveProperty('dir');
    expect(plugin).not.toHaveProperty('icon');
    expect(repo.hasIcon('telegram')).toBe(true);
    expect(await repo.readIcon('telegram')).toMatchObject({
      type: 'image/svg+xml',
      bytes: new TextEncoder().encode('<svg/>'),
    });

    expect(plugin).toMatchObject({
      id: 'telegram',
      builtin: false,
      name: 'Telegram',
      description: 'Bot',
      version: '1.0.0',
      author: 'Alex Hong',
      homepage: 'https://example.com',
      license: 'MIT',
      profiles: {},
    });
    expect(plugin?.error).toBeUndefined();
    expect(Object.keys(plugin?.nodes ?? {})).toEqual(['echo']);
    expect(Object.keys(plugin?.sources ?? {})).toEqual(['list']);
    expect(
      await plugin?.nodes['echo']?.execute(
        { input: { text: 'Hello' } },
        {
          signal: new AbortController().signal,
          notify: async () => {},
          updateTask: async () => {},
          store: memoryStore(),
        },
      ),
    ).toEqual({ text: 'Hello' });
  });

  it('reads locale files (package.nls*.json) and preserves %key% as is', async () => {
    await writePlugin(userDir, 'test', {
      manifest: manifest({ name: '%plugin.name%' }),
      files: {
        'index.js': `export default { nodes: { echo: { name: '%node.echo.name%', execute() {} } } };`,
        'package.nls.json': JSON.stringify({ 'plugin.name': 'Test' }),
        'package.nls.ko.json': JSON.stringify({
          'plugin.name': { message: 'Test', comment: 'Plugin name' },
        }),
      },
    });

    const plugin = (await loaded()).get('test');

    expect(plugin?.error).toBeUndefined();
    expect(plugin?.name).toBe('%plugin.name%');
    expect(plugin?.nodes['echo']?.name).toBe('%node.echo.name%');
    expect(plugin?.nls?.base?.get('plugin.name')).toBe('Test');
    expect(plugin?.nls?.ko?.get('plugin.name')).toBe('Test');
    expect(plugin?.nls?.en).toBeUndefined();
  });

  it('does not throw error even if locale files are missing', async () => {
    await writePlugin(userDir, 'test');

    const plugin = (await loaded()).get('test');

    expect(plugin?.error).toBeUndefined();
    expect(plugin?.nls).toEqual({});
  });

  it('if no yesChef.name, uses the name as ID', async () => {
    await writePlugin(userDir, 'test');

    expect((await loaded()).get('test')?.name).toBe('test');
  });

  it('reads entry point specified in main', async () => {
    await writePlugin(userDir, 'test', {
      manifest: { ...manifest(), main: 'dist/main.js' },
      files: { 'dist/main.js': MODULE },
    });

    expect((await loaded()).node('test/echo')).not.toBeNull();
  });

  it('if main is missing, reads index.js', async () => {
    // Fields with undefined values are omitted when written in JSON format
    await writePlugin(userDir, 'test', {
      manifest: { ...manifest(), main: undefined },
    });

    expect((await loaded()).node('test/echo')).not.toBeNull();
  });

  it('reads module.exports from CommonJS modules as default export', async () => {
    await writePlugin(userDir, 'test', {
      manifest: { ...manifest(), main: 'index.cjs' },
      files: {
        'index.cjs': `module.exports = { nodes: { echo: { name: 'E', execute() {} } } };`,
      },
    });

    expect((await loaded()).node('test/echo')).not.toBeNull();
  });

  it('reads plugins from default plugin folder as builtin', async () => {
    await writePlugin(builtinDir, 'chef-core');
    await writePlugin(userDir, 'test');

    const repo = await loaded();

    expect(repo.get('chef-core')?.builtin).toBe(true);
    expect(repo.get('test')?.builtin).toBe(false);
  });

  it('if builtinDir is null, reads only user plugins', async () => {
    await writePlugin(builtinDir, 'chef-core');
    await writePlugin(userDir, 'test');

    const ids = (await loaded({ builtin: false })).list().map(({ id }) => id);

    expect(ids).toEqual(['test']);
  });

  it('keeps base plugin first followed by ID order', async () => {
    await writePlugin(builtinDir, 'chef-core');
    await writePlugin(userDir, 'b');
    await writePlugin(userDir, 'a');
    await writePlugin(userDir, 'Z');

    const ids = (await loaded()).list().map(({ id }) => id);

    expect(ids).toEqual(['chef-core', 'Z', 'a', 'b']);
  });

  it('skips hidden folders and files', async () => {
    await writePlugin(userDir, 'test');
    await writePlugin(userDir, '.git');
    await writeFile(path.join(userDir, '.DS_Store'), '');
    await writeFile(path.join(userDir, 'README.md'), '# Plugin');

    const ids = (await loaded()).list().map(({ id }) => id);

    expect(ids).toEqual(['test']);
    expect(logs).toEqual([]);
  });

  it('skips folders with invalid names for IDs', async () => {
    await writePlugin(userDir, 'test');
    await writePlugin(userDir, 'my plugin');

    const ids = (await loaded()).list().map(({ id }) => id);

    expect(ids).toEqual(['test']);
    expect(logs).toEqual([expect.stringContaining('my plugin')]);
  });

  it('skips plugin for user with same ID as base plugin', async () => {
    await writePlugin(builtinDir, 'chef-core', {
      manifest: manifest({ name: 'Default' }),
    });
    await writePlugin(userDir, 'chef-core', {
      manifest: manifest({ name: 'Fake' }),
    });

    const repo = await loaded();

    expect(repo.list().map(({ name }) => name)).toEqual(['Default']);
    expect(logs).toEqual([
      expect.stringContaining(path.join(userDir, 'chef-core')),
    ]);
  });

  it("does not use user's core folder if base plugin folder is missing", async () => {
    await writePlugin(userDir, 'chef-core');

    expect((await loaded({ builtin: false })).list()).toEqual([]);
    expect(logs).toHaveLength(1);
  });

  it('reads code folder added via symbolic link', async () => {
    const source = await writePlugin(path.join(root, 'dev'), 'linked');
    await mkdir(path.join(userDir, 'linked'), { recursive: true });
    await symlink(source, path.join(userDir, 'linked', 'package'));

    expect((await loaded()).node('linked/echo')).not.toBeNull();
  });

  it("reads code in {ID}/package/ for user's plugin", async () => {
    const dir = await writePlugin(userDir, 'test');

    const plugin = (await loaded()).get('test');

    expect(dir).toBe(path.join(userDir, 'test', 'package'));
    expect(plugin).toMatchObject({ id: 'test', builtin: false });
    expect(plugin?.error).toBeUndefined();
  });

  it('removes folder without package/ from list: skips folders with only data left', async () => {
    await writePlugin(userDir, 'test');
    await mkdir(path.join(userDir, 'removed', 'profiles'), { recursive: true });
    await writeFile(path.join(userDir, 'removed', 'store.json'), '{}');

    const repo = await loaded();

    expect(repo.list().map(({ id }) => id)).toEqual(['test']);
    expect(repo.get('removed')).toBeNull();
    expect(logs).toEqual([]);
  });

  it('does not read code directly under plugin folder (old structure)', async () => {
    await mkdir(path.join(userDir, 'old'), { recursive: true });
    await writeFile(
      path.join(userDir, 'old', 'package.json'),
      JSON.stringify(manifest()),
    );
    await writeFile(path.join(userDir, 'old', 'index.js'), MODULE);

    expect((await loaded()).list()).toEqual([]);
  });

  it("silently skips built-in plugin's data folder (without package/) and uses built-in plugin", async () => {
    await writePlugin(builtinDir, 'chef-core', {
      manifest: manifest({ name: 'Default' }),
    });
    await mkdir(path.join(userDir, 'chef-core', 'profiles'), {
      recursive: true,
    });

    const repo = await loaded();

    expect(repo.list().map(({ name }) => name)).toEqual(['Default']);
    expect(repo.get('chef-core')?.builtin).toBe(true);
    expect(logs).toEqual([]);
  });
});

describe('returns unreads plugin', () => {
  it('lists the plugin with its error and metadata without throwing', async () => {
    await writePlugin(userDir, 'broken', {
      manifest: { ...manifest({ name: 'Broken' }), main: 'missing.js' },
    });
    await writePlugin(userDir, 'ok');

    const repo = await loaded();

    expect(repo.list().map(({ id }) => id)).toEqual(['broken', 'ok']);
    expect(repo.get('broken')).toMatchObject({
      name: 'Broken',
      version: '1.0.0',
      error: expect.any(String),
      profiles: {},
      nodes: {},
      sources: {},
    });
    expect(logs).toEqual([expect.stringContaining('broken')]);
  });

  it('reports a missing package.json', async () => {
    await writePlugin(userDir, 'test', { manifest: null });

    expect(await errorOf('test')).toBe('Missing package.json.');
  });

  it('reports invalid JSON in package.json', async () => {
    await writePlugin(userDir, 'test', { manifest: '{ "name": ' });

    expect(await errorOf('test')).toMatch('Invalid JSON in package.json');
  });

  it('keeps suggestion to use %key% when name is language-specific object', async () => {
    await writePlugin(userDir, 'test', {
      manifest: manifest({ name: { ko: 'Test', en: 'Test' } }),
    });

    expect(await errorOf('test')).toMatch(
      /^Use strings for yesChef\.name in package\.json\. .*"%key%"/,
    );
  });

  it.each([
    ['invalid JSON', '{ "a": ', 'Invalid JSON in package.nls.ko.json'],
    [
      'non-object root',
      '[]',
      'The root of package.nls.ko.json must be an object.',
    ],
    [
      'non-string value',
      '{"plugin.name":{"text":"Test"}}',
      'Values in package.nls.ko.json must be strings or { "message": string } objects: "plugin.name"',
    ],
  ])(
    'reports a %s message file while retaining valid translations and metadata',
    async (_, content, reason) => {
      await writePlugin(userDir, 'test', {
        manifest: manifest({ name: '%plugin.name%' }),
        files: {
          'index.js': `globalThis.yesChefNlsLoaded = true; export default {};`,
          'package.nls.json': JSON.stringify({ 'plugin.name': 'Test' }),
          'package.nls.ko.json': content,
        },
      });

      const plugin = (await loaded()).get('test');

      expect(plugin).toMatchObject({
        name: '%plugin.name%',
        version: '1.0.0',
        error: expect.stringContaining(reason),
        nodes: {},
      });
      expect(plugin?.nls?.base?.get('plugin.name')).toBe('Test');
      expect(logs).toEqual([expect.stringContaining(reason)]);
      // The module will not be loaded if the language file is incorrect
      expect('yesChefNlsLoaded' in globalThis).toBe(false);
    },
  );

  it('keeps supported version when yesChef.apiVersion is missing', async () => {
    await writePlugin(userDir, 'test', {
      manifest: { ...manifest(), yesChef: undefined },
    });

    expect(await errorOf('test')).toMatch('This app supports API version 1');
  });

  it('does not load module when apiVersion is unsupported', async () => {
    await writePlugin(userDir, 'test', {
      manifest: manifest({ apiVersion: 2 }),
      files: {
        'index.js': `globalThis.yesChefLoaded = true; export default {};`,
      },
    });

    expect(await errorOf('test')).toMatch(
      'Unsupported plugin API version 2. This app supports API version 1.',
    );
    expect('yesChefLoaded' in globalThis).toBe(false);
  });

  it('reports a missing entry point', async () => {
    await writePlugin(userDir, 'test', { files: {} });

    expect(await errorOf('test')).toMatch('File not found: index.js');
  });

  it.each([
    ['parent directory', '../outside.js'],
    ['absolute path', path.join(tmpdir(), 'outside.js')],
  ])('reports an invalid entry point (%s)', async (_, main) => {
    await writePlugin(userDir, 'test', { manifest: { ...manifest(), main } });

    expect(await errorOf('test')).toMatch(
      'Path points outside the code directory',
    );
  });

  it('reports entry point symlinks that resolve outside the package', async () => {
    await writeFile(path.join(root, 'outside.js'), MODULE);
    const dir = await writePlugin(userDir, 'test', { files: {} });
    await symlink(path.join(root, 'outside.js'), path.join(dir, 'index.js'));

    expect(await errorOf('test')).toMatch(
      'Path points outside the code directory',
    );
  });

  it('reports syntax errors in the plugin', async () => {
    await writePlugin(userDir, 'test', {
      files: { 'index.js': 'export default {' },
    });

    expect(await errorOf('test')).toMatch('Could not load the module');
  });

  it('keeps the original message when thrown at top level', async () => {
    await writePlugin(userDir, 'test', {
      files: { 'index.js': `throw new Error('Missing token');` },
    });

    expect(await errorOf('test')).toBe(
      'Could not load the module: Missing token',
    );
  });

  it('reports imports of missing packages', async () => {
    await writePlugin(userDir, 'test', {
      files: {
        'index.js': `import 'yes-chef-missing-package'; export default {};`,
      },
    });

    expect(await errorOf('test')).toMatch('yes-chef-missing-package');
  });

  it.each([
    ['missing default export', 'export const nodes = {};'],
    ['function as default export', 'export default () => ({});'],
  ])('reports a plugin load error for %s', async (_, source) => {
    await writePlugin(userDir, 'test', { files: { 'index.js': source } });

    expect(await errorOf('test')).toBe('The default export must be an object.');
  });

  it("keeps which node property is wrong when definition doesn't match contract", async () => {
    await writePlugin(userDir, 'test', {
      files: {
        'index.js': `export default { nodes: { echo: { name: 'Echo' } } };`,
      },
    });

    expect(await errorOf('test')).toBe(
      'Node "echo".execute must be a function.',
    );
  });
});

describe('creates plugin repo: icon', () => {
  /** Module with an icon assigned to a single node (`echo`) and a single data source (`list`) */
  const withIcons = (node: string, source?: string) => `
export default {
  nodes: { echo: { name: 'E', icon: ${JSON.stringify(node)}, execute() {} } },
  sources: { list: { name: 'L', ${source ? `icon: ${JSON.stringify(source)},` : ''} items() { return []; } } },
};
`;

  it('reads without icon when plugin icon is incorrect', async () => {
    await writeFile(path.join(root, 'outside.svg'), '<svg/>');
    await writePlugin(userDir, 'test', {
      manifest: manifest({ icon: '../outside.svg' }),
    });

    const repo = await loaded();
    expect(repo.get('test')?.error).toBeUndefined();
    expect(repo.hasIcon('test')).toBe(false);
    expect(await repo.readIcon('test')).toBeNull();
    expect(logs).toEqual([expect.stringContaining('../outside.svg')]);
  });

  it.each([
    ['format', 'icon.gif'],
    ['missing file', 'missing.svg'],
    ['non-string value', 3],
  ])('reads without icon when plugin icon is %s', async (_, icon) => {
    await writePlugin(userDir, 'test', {
      manifest: manifest({ icon }),
      files: { 'index.js': MODULE, 'icon.gif': '' },
    });

    const repo = await loaded();
    expect(repo.get('test')?.error).toBeUndefined();
    expect(repo.hasIcon('test')).toBe(false);
    expect(await repo.readIcon('test')).toBeNull();
    expect(logs).toHaveLength(1);
  });

  it('reads without icon when icon link points outside', async () => {
    await writeFile(path.join(root, 'outside.svg'), '<svg/>');
    const dir = await writePlugin(userDir, 'test', {
      manifest: manifest({ icon: 'icon.svg' }),
    });
    await symlink(path.join(root, 'outside.svg'), path.join(dir, 'icon.svg'));

    expect((await loaded()).hasIcon('test')).toBe(false);
  });

  it('reads icon for unreads plugin', async () => {
    await writePlugin(userDir, 'test', {
      manifest: manifest({ apiVersion: 2, icon: 'icon.svg' }),
      files: { 'icon.svg': '<svg/>' },
    });

    const repo = await loaded();
    expect(repo.hasIcon('test')).toBe(true);
    expect((await repo.readIcon('test'))?.bytes).toEqual(
      new TextEncoder().encode('<svg/>'),
    );
  });

  it('readIcon: returns icon for node and data source', async () => {
    await writePlugin(userDir, 'test', {
      manifest: manifest({ icon: 'icon.svg' }),
      files: {
        'index.js': withIcons('icons/echo.svg', 'icons/list.png'),
        'icon.svg': '<svg/>',
        'icons/echo.svg': '<svg id="node"/>',
        'icons/list.png': 'png-list',
      },
    });

    const repo = await loaded();

    const node = { kind: 'node', name: 'echo' } as const;
    const source = { kind: 'source', name: 'list' } as const;
    for (const item of [undefined, node, source])
      expect(repo.hasIcon('test', item)).toBe(true);
    expect(await repo.readIcon('test')).toEqual({
      type: 'image/svg+xml',
      bytes: new TextEncoder().encode('<svg/>'),
    });
    expect(await repo.readIcon('test', node)).toEqual({
      type: 'image/svg+xml',
      bytes: new TextEncoder().encode('<svg id="node"/>'),
    });
    expect(await repo.readIcon('test', source)).toEqual({
      type: 'image/png',
      bytes: new TextEncoder().encode('png-list'),
    });
  });
  it('does not show same icon for plugin and file as separate icons', async () => {
    await writePlugin(userDir, 'test', {
      manifest: manifest({ icon: 'icon.svg' }),
      files: { 'index.js': withIcons('./icon.svg'), 'icon.svg': '<svg/>' },
    });
    const repo = await loaded();
    const node = { kind: 'node', name: 'echo' } as const;
    expect(repo.hasIcon('test')).toBe(true);
    expect(repo.hasIcon('test', node)).toBe(false);
    expect(await repo.readIcon('test', node)).toEqual(
      await repo.readIcon('test'),
    );
  });

  it('reads icon on request and loads it, rejects link moved outside folder', async () => {
    const dir = await writePlugin(userDir, 'test', {
      manifest: manifest({ icon: 'icon.svg' }),
      files: { 'index.js': MODULE, 'icon.svg': '<svg/>' },
    });
    const repo = await loaded();
    const file = path.join(dir, 'icon.svg');
    expect(await repo.readIcon('test')).toEqual({
      type: 'image/svg+xml',
      bytes: new TextEncoder().encode('<svg/>'),
    });
    await rm(file);
    expect(await repo.readIcon('test')).toBeNull();
    const outside = path.join(root, 'outside.svg');
    await writeFile(outside, 'outside');
    await symlink(outside, file);
    expect(await repo.readIcon('test')).toBeNull();
  });

  it('readIcon: returns plugin icon if node has no icon', async () => {
    await writePlugin(userDir, 'test', {
      manifest: manifest({ icon: 'icon.svg' }),
      files: { 'index.js': MODULE, 'icon.svg': '<svg/>' },
    });

    const repo = await loaded();

    const node = { kind: 'node', name: 'echo' } as const;
    expect(repo.hasIcon('test', node)).toBe(false);
    expect((await repo.readIcon('test', node))?.bytes).toEqual(
      new TextEncoder().encode('<svg/>'),
    );
  });

  it('readIcon: retains wrong node icon and returns plugin icon', async () => {
    await writeFile(path.join(root, 'outside.svg'), '<svg/>');
    await writePlugin(userDir, 'test', {
      manifest: manifest({ icon: 'icon.svg' }),
      files: {
        'index.js': withIcons('../../outside.svg'),
        'icon.svg': '<svg/>',
      },
    });

    const repo = await loaded();

    expect(repo.get('test')?.error).toBeUndefined();
    const node = { kind: 'node', name: 'echo' } as const;
    expect(repo.hasIcon('test', node)).toBe(false);
    expect((await repo.readIcon('test', node))?.bytes).toEqual(
      new TextEncoder().encode('<svg/>'),
    );
    expect(logs).toEqual([expect.stringContaining('echo')]);
  });

  it('readIcon: returns null if no icon exists', async () => {
    await writePlugin(userDir, 'test');

    const repo = await loaded();

    expect(await repo.readIcon('test')).toBeNull();
    expect(
      await repo.readIcon('test', { kind: 'node', name: 'echo' }),
    ).toBeNull();
  });

  it('readIcon: returns null if plugin or node does not exist', async () => {
    await writePlugin(userDir, 'test', {
      manifest: manifest({ icon: 'icon.svg' }),
      files: { 'index.js': MODULE, 'icon.svg': '<svg/>' },
    });

    const repo = await loaded();

    expect(await repo.readIcon('missing')).toBeNull();
    expect(
      await repo.readIcon('test', { kind: 'node', name: 'list' }),
    ).toBeNull();
    expect(
      await repo.readIcon('test', { kind: 'source', name: 'toString' }),
    ).toBeNull();
  });
});

describe('createPluginRepo: finds repository', () => {
  it('node and source use plugin and definition to find', async () => {
    await writePlugin(userDir, 'test');

    const repo = await loaded();
    const plugin = repo.get('test');

    expect(repo.node('test/echo')).toEqual({
      plugin,
      name: 'echo',
      def: plugin?.nodes['echo'],
    });
    expect(repo.source('test/list')).toEqual({
      plugin,
      name: 'list',
      def: plugin?.sources['list'],
    });
  });

  it.each([
    ['invalid use', 'test'],
    ['two slashes in use', 'test/echo/x'],
    ['Missing plugin', 'missing/echo'],
    ['missing node', 'test/list'],
    ['built-in object property', 'test/toString'],
  ])('returns null if %s', async (_, use) => {
    await writePlugin(userDir, 'test');

    expect((await loaded()).node(use)).toBeNull();
  });

  it('returns null if node is from unreads plugin', async () => {
    await writePlugin(userDir, 'test', {
      manifest: manifest({ apiVersion: 2 }),
    });

    const repo = await loaded();

    expect(repo.get('test')).not.toBeNull();
    expect(repo.node('test/echo')).toBeNull();
  });

  it('returns null if ID does not exist', async () => {
    expect((await loaded()).get('missing')).toBeNull();
  });
});

describe('createPluginRepo: reload plugin', () => {
  const moduleNamed = (name: string) =>
    `export default { nodes: { echo: { name: ${JSON.stringify(name)}, execute() {} } } };`;

  it('reloads corrected entry point', async () => {
    const dir = await writePlugin(userDir, 'test', {
      files: { 'index.js': moduleNamed('Initial') },
    });
    const repo = await loaded();

    await writeFile(path.join(dir, 'index.js'), moduleNamed('Fixed'));
    await repo.load();

    expect(repo.node('test/echo')?.def.name).toBe('Fixed');
  });

  it('reloads corrected package.json', async () => {
    await writePlugin(userDir, 'test');
    const repo = await loaded();

    await writePlugin(userDir, 'test', {
      manifest: manifest({ name: 'New name' }),
    });
    await repo.load();

    expect(repo.get('test')?.name).toBe('New name');
  });

  it('corrected plugin no longer has error', async () => {
    const dir = await writePlugin(userDir, 'test', {
      files: { 'index.js': `throw new Error('Broken');` },
    });
    const repo = await loaded();

    await writeFile(path.join(dir, 'index.js'), MODULE);
    await repo.load();

    expect(repo.get('test')?.error).toBeUndefined();
  });

  it('newly added plugin appears and removed plugin disappears', async () => {
    const removed = await writePlugin(userDir, 'old');
    const repo = await loaded();

    await rm(removed, { recursive: true });
    await writePlugin(userDir, 'new');
    await repo.load();

    expect(repo.list().map(({ id }) => id)).toEqual(['new']);
    expect(repo.get('old')).toBeNull();
  });

  it('even if loaded multiple times, result of later load remains', async () => {
    // The initial reader waits until test is triggered, starting from the top level.
    const started = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    Object.assign(globalThis, {
      yesChefStarted: started.resolve,
      yesChefRelease: release.promise,
    });
    const dir = await writePlugin(userDir, 'test', {
      files: {
        'index.js': `
globalThis.yesChefStarted();
await globalThis.yesChefRelease;
${moduleNamed('Initial')}`,
      },
    });
    const repo = repoOf();

    try {
      const first = repo.load();
      await started.promise;
      await writeFile(path.join(dir, 'index.js'), moduleNamed('Fixed'));
      const second = repo.load();
      // Creates a gap for the subsequent load to complete, executing sequentially so that each load runs only
      // after the previous one has finished.
      await delay(100);
      release.resolve();
      await Promise.all([first, second]);
    } finally {
      for (const key of ['yesChefStarted', 'yesChefRelease']) {
        Reflect.deleteProperty(globalThis, key);
      }
    }

    expect(repo.node('test/echo')?.def.name).toBe('Fixed');
  });
});

describe('defaultBuiltinDir', () => {
  it("core package's plugins folder", () => {
    expect(defaultBuiltinDir()).toBe(
      path.resolve(import.meta.dirname, '../../plugins'),
    );
  });
});
