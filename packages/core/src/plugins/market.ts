import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { z } from 'zod';
import { CORE_PLUGIN_ID, MarketError, PLUGIN_API_VERSION, type PluginManager, type PluginMarket } from './types.js';

const run = promisify(execFile);
const label = z.object({ ko: z.string().min(1), en: z.string().min(1) });
const digest = z.string().regex(/^[a-f0-9]{64}$/);
const version = z.string().regex(/^(0|[1-9]\d{0,8})(\.(0|[1-9]\d{0,8})){2}$/);
const item = z.object({
  id: z
    .string()
    .regex(/^[a-z0-9][a-z0-9_-]{0,63}$/)
    .refine((id) => id !== CORE_PLUGIN_ID),
  version,
  apiVersion: z.number().int(),
  name: label,
  description: label,
  icon: z.base64().max(131072),
  files: z.strictObject({
    'package.json': digest,
    'index.js': digest,
    'icon.svg': digest,
    'package.nls.json': digest,
    'package.nls.ko.json': digest,
  }),
});
const index = z
  .object({ version: z.literal(1), plugins: z.array(item) })
  .refine(({ plugins }) => new Set(plugins.map((p) => p.id)).size === plugins.length);

async function git(cwd: string, ...args: string[]) {
  try {
    const { stdout } = await run('git', args, {
      cwd,
      encoding: 'buffer',
      maxBuffer: 8 * 1024 * 1024,
      timeout: 30000,
      windowsHide: true,
      env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GCM_INTERACTIVE: 'never' },
    });
    return stdout;
  } catch {
    throw new MarketError(
      'Could not read the marketplace. Check your Git installation, repository access and network connection.',
    );
  }
}

// Does not check out. Uses Git authentication as-is and reads indexed files as regular files.
async function snapshot<T>(
  market: PluginMarket,
  use: (revision: string, plugins: z.infer<typeof item>[], read: (path: string) => Promise<Buffer>) => Promise<T>,
): Promise<T> {
  const dir = await mkdtemp(join(tmpdir(), 'yes-chef-market-'));
  try {
    await git(dir, 'clone', '--bare', '--depth=1', '--no-tags', '--single-branch', '--', market.url, '.');
    const revision = (await git(dir, 'rev-parse', 'HEAD')).toString().trim();
    const read = (path: string) => git(dir, 'cat-file', 'blob', revision + ':' + path);
    const result = index.safeParse(JSON.parse((await read('index.json')).toString()));
    if (!result.success) throw new MarketError('Check the format of the marketplace index.json file.');
    return await use(revision, result.data.plugins, read);
  } catch (error) {
    if (error instanceof SyntaxError) throw new MarketError('Could not read the marketplace JSON.');
    throw error;
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

export function createMarketReader(markets: readonly PluginMarket[]): Omit<PluginManager, 'replace'> {
  function market(id: string) {
    const found = markets.find((m) => m.id === id);
    if (!found) throw new MarketError('The plugin marketplace is not configured.');
    return found;
  }
  return {
    markets,
    browse: (id) =>
      snapshot(market(id), async (revision, entries) => ({
        revision,
        plugins: entries.map((entry) => {
          const { id: plugin, version, apiVersion, name, description, icon } = entry;
          return { id: plugin, version, supported: apiVersion === PLUGIN_API_VERSION, name, description, icon };
        }),
      })),
    download: (request) =>
      snapshot(market(request.market), async (revision, entries, read) => {
        const entry = entries.find((p) => p.id === request.id);
        if (
          !entry ||
          revision !== request.revision ||
          entry.version !== request.version ||
          entry.apiVersion !== PLUGIN_API_VERSION
        ) {
          throw new MarketError('The marketplace or installation state has changed. Refresh the list.');
        }
        const files = new Map<string, Uint8Array>();
        for (const [name, hash] of Object.entries(entry.files)) {
          const bytes = await read('plugins/' + entry.id + '/' + name);
          if (createHash('sha256').update(bytes).digest('hex') !== hash)
            throw new MarketError('The marketplace files do not match the index.');
          files.set(name, bytes);
        }
        const manifest = JSON.parse(Buffer.from(files.get('package.json')!).toString());
        if (
          manifest?.name !== 'yes-chef-plugin-' + entry.id ||
          manifest.version !== entry.version ||
          manifest.yesChef?.apiVersion !== entry.apiVersion ||
          manifest.type !== 'module' ||
          manifest.main !== 'index.js'
        ) {
          throw new MarketError('Invalid plugin ID, version, entry point or API version.');
        }
        return { market: request.market, files };
      }),
  };
}
