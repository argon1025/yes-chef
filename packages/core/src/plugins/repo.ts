import { createMarketReader } from './market.js';
import { changePackage, origin, recoverPackage } from './package-files.js';
import { SerialQueue } from '../serial.js';
import { isAbsent, entryNames } from '../files.js';
import { CoreError, diagnostic, errorMessage } from '../errors.js';
import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { ID_PATTERN, splitUse } from '@yes-chef/workflow';
import { readDefinition, type PluginDefinition } from './definition.js';
import { checkApiVersion, MANIFEST_FILE, parseManifest } from './manifest.js';
import { LANGUAGES } from '../languages.js';
import { nlsFile, parseNls } from './nls.js';
import { resolveIcon, resolveInside, readIcon } from './paths.js';
import {
  CORE_PLUGIN_ID,
  type PluginMarket,
  type MarketStore,
  type Found,
  type LoadedPlugin,
  type IconPart,
  type PluginNls,
  type PluginRepo,
} from './types.js';

interface PluginRepoOptions {
  builtinDir: string | null;
  userDir: string;
  markets?: readonly PluginMarket[];
  marketStore?: MarketStore;
  log?: (message: string, error?: unknown) => void;
}

type Log = NonNullable<PluginRepoOptions['log']>;

interface Entry {
  dir: string;
  plugin: LoadedPlugin;
  icons: Map<string, string>;
}

// An empty key uses the plugin's default icon.
const iconKey = (part?: IconPart) => (part ? `${part.kind}:${part.name}` : '');

const EMPTY: PluginDefinition = { profiles: {}, nodes: {}, sources: {} };

const PACKAGE_DIR = 'package';

export function defaultBuiltinDir(): string {
  return fileURLToPath(new URL('../../plugins', import.meta.url));
}

async function isDirectory(file: string) {
  return (await stat(file).catch(() => null))?.isDirectory() ?? false;
}

interface Folder {
  id: string;
  dir: string;
}

async function pluginFolders(root: string, log: Log): Promise<Folder[]> {
  const names = await entryNames(root).catch((error: unknown) => {
    log(`Could not read the plugin directory: ${root}`, error);
    return [];
  });
  const folders: Folder[] = [];
  for (const name of names) {
    const dir = path.resolve(root, name);
    if (!(await isDirectory(dir))) continue;
    if (!ID_PATTERN.test(name)) {
      log(`Skipping ${dir}. Plugin IDs may contain only ASCII letters, digits, underscores and hyphens.`);
      continue;
    }
    folders.push({ id: name, dir });
  }
  return folders;
}

export async function readNls(dir: string): Promise<{ nls: PluginNls; error?: string }> {
  const nls: PluginNls = {};
  const problems: string[] = [];
  for (const lang of [undefined, ...LANGUAGES]) {
    const file = nlsFile(lang);
    try {
      const parsed = parseNls(await readFile(path.join(dir, file), 'utf8'), file);
      if ('error' in parsed) problems.push(parsed.error);
      else nls[lang ?? 'base'] = parsed.messages;
    } catch (error) {
      if (!isAbsent(error)) problems.push(`Could not read ${file}: ${errorMessage(error)}`);
    }
  }
  return problems.length > 0 ? { nls, error: problems.join(' ') } : { nls };
}

let imports = 0;

/**
 * Give the entry point a fresh URL (`?load=n`) on each `load` to bypass the Node module cache. Imported files keep
 * their URLs and remain cached. Bundle the plugin into a single file or restart the app to pick up changes in
 * dependencies. Node keeps previous modules in memory, so reload only on user request.
 */
async function importFresh(file: string): Promise<unknown> {
  // Windows paths like `C:\…` are converted to `file:///C:/…` format.
  const url = pathToFileURL(file);
  url.searchParams.set('load', String(++imports));
  return import(/* @vite-ignore */ url.href);
}

async function readPlugin(folder: Folder, builtin: boolean, log: Log): Promise<Entry> {
  const { id, dir } = folder;
  const icons = new Map<string, string>();
  const plugin: LoadedPlugin = { id, builtin, name: id, ...EMPTY };
  if (!builtin) {
    const market = await origin(dir);
    if (market) plugin.market = market;
  }
  const failed = (error: string, cause?: unknown): Entry => {
    log(`Could not load plugin ${id}: ${error}`, cause);
    return { dir, plugin: { ...plugin, error }, icons };
  };
  async function icon(file: unknown, owner: string) {
    if (file === undefined) return;
    const result = await resolveIcon(dir, file);
    if ('file' in result) return result.file;
    log(`Skipping the ${owner}icon for plugin ${id}. ${result.error}`);
  }

  let content: string;
  try {
    content = await readFile(path.join(dir, MANIFEST_FILE), 'utf8');
  } catch (error) {
    return failed(
      isAbsent(error) ? `Missing ${MANIFEST_FILE}.` : `Could not read ${MANIFEST_FILE}: ${errorMessage(error)}`,
    );
  }
  const parsed = parseManifest(content);
  if ('error' in parsed) return failed(parsed.error);
  const { manifest } = parsed;
  // Read the metadata first so that a plugin that fails to load still shows its name and icon. The name may be a
  // `%key%` placeholder, so read the translations too.
  const nls = await readNls(dir);
  Object.assign(plugin, manifest.meta, { nls: nls.nls });
  const file = await icon(manifest.icon, '');
  if (file) icons.set('', file);
  if (nls.error !== undefined) return failed(nls.error);

  const unsupported = checkApiVersion(manifest.apiVersion);
  if (unsupported !== null) return failed(unsupported);

  const entry = await resolveInside(dir, manifest.main);
  if ('error' in entry) {
    return failed(`Invalid entry point. ${entry.error}`);
  }
  let module: { default?: unknown };
  try {
    module = (await importFresh(entry.file)) as { default?: unknown };
  } catch (error) {
    return failed(`Could not load the module: ${errorMessage(error)}`, error);
  }

  const read = readDefinition(module.default);
  if ('error' in read) return failed(read.error);
  const { nodes, sources } = read.definition;
  for (const [kind, label, defs] of [
    ['node', 'node', nodes],
    ['source', 'data source', sources],
  ] as const) {
    for (const [name, def] of Object.entries(defs)) {
      const file = await icon(def.icon, `${label} ${name} `);
      if (file && file !== icons.get('')) icons.set(iconKey({ kind, name }), file);
    }
  }
  return { dir, plugin: { ...plugin, ...read.definition }, icons };
}

async function readAll(builtinDir: string | null, userDir: string, log: Log): Promise<Map<string, Entry>> {
  const builtin = builtinDir === null ? [] : await pluginFolders(builtinDir, log);
  // Even if the default plugin folder is not passed, `chef-core` is not treated as a user plugin.
  const reserved = new Set([CORE_PLUGIN_ID, ...builtin.map(({ id }) => id)]);
  const user: Folder[] = [];
  for (const { id, dir } of await pluginFolders(userDir, log)) {
    await recoverPackage(dir);
    const code = path.join(dir, PACKAGE_DIR);
    // Without `package/`, the folder holds only the profiles and stored data of a built-in or removed plugin.
    if (!(await isDirectory(code))) continue;
    if (reserved.has(id)) {
      log(`A built-in plugin has the same ID and takes precedence. Skipping ${code}.`);
      continue;
    }
    user.push({ id, dir: code });
  }
  const entries = await Promise.all([
    ...builtin.map((folder) => readPlugin(folder, true, log)),
    ...user.map((folder) => readPlugin(folder, false, log)),
  ]);
  return new Map(entries.map((entry) => [entry.plugin.id, entry]));
}

export function createPluginRepo(options: PluginRepoOptions): PluginRepo {
  const { builtinDir, userDir, log = console.warn } = options;
  let entries = new Map<string, Entry>();
  const queue = new SerialQueue();
  function find<T>(use: string, defsOf: (plugin: LoadedPlugin) => Record<string, T>): Found<T> | null {
    const parsed = splitUse(use);
    if (parsed === null) return null;
    const plugin = entries.get(parsed.plugin)?.plugin;
    if (plugin === undefined || plugin.error !== undefined) return null;
    const defs = defsOf(plugin);
    const def = Object.hasOwn(defs, parsed.name) ? defs[parsed.name] : undefined;
    if (def === undefined) return null;
    return { plugin, name: parsed.name, def };
  }

  const get = (id: string) => entries.get(id)?.plugin ?? null;
  return {
    manager: {
      ...createMarketReader(options.markets ?? [], options.marketStore),
      replace: (id, pack, check) =>
        queue.run('plugins', async () => {
          const old = get(id);
          if (
            !ID_PATTERN.test(id) ||
            id === CORE_PLUGIN_ID ||
            old?.builtin ||
            (old && (!old.market || (pack && old.market !== pack.market)))
          ) {
            throw new CoreError(
              'CONFLICT',
              diagnostic(
                'PLUGIN_IMMUTABLE',
                'Cannot modify a built-in plugin, a manually installed plugin or a plugin from another marketplace.',
              ),
            );
          }
          if (!pack) check(null);
          const root = path.join(userDir, id);
          const entry = await changePackage(root, old?.market, pack, async (dir) => {
            const candidate = await readPlugin({ id, dir }, false, log);
            if (candidate.plugin.error)
              throw new CoreError('CONFLICT', diagnostic('PLUGIN_LOAD_FAILED', candidate.plugin.error, { plugin: id }));
            check(candidate.plugin);
            const target = path.join(root, PACKAGE_DIR);
            for (const [key, file] of candidate.icons)
              candidate.icons.set(key, path.join(target, path.relative(dir, file)));
            return { ...candidate, dir: target };
          });
          if (entry) entries.set(id, entry);
          else entries.delete(id);
        }),
    },
    // Replaces all at once in the order of default and user folders, which are already sorted.
    load: () =>
      queue.run('plugins', async () => {
        entries = await readAll(builtinDir, userDir, log);
      }),
    list: () =>
      Array.from(entries.values(), (entry) => entry.plugin).sort(
        (a, b) => Number(b.builtin) - Number(a.builtin) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
      ),
    get,

    node(use) {
      return find(use, (plugin) => plugin.nodes);
    },

    source(use) {
      return find(use, (plugin) => plugin.sources);
    },

    hasIcon: (id, part) => entries.get(id)?.icons.has(iconKey(part)) ?? false,
    async readIcon(id, part) {
      const entry = entries.get(id);
      if (!entry) return null;
      const { dir, plugin, icons } = entry;
      // Replaces only registered items with the default icon.
      if (part && !Object.hasOwn(part.kind === 'node' ? plugin.nodes : plugin.sources, part.name)) return null;
      return readIcon(dir, icons.get(iconKey(part)) ?? icons.get('') ?? null);
    },
  };
}
