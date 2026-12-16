import { promisify } from 'node:util';
import { execFile } from 'node:child_process';
import { posix, win32 } from 'node:path';
import type { RunningCore } from '@yes-chef/core';
import type { PluginInfo } from '@yes-chef/core/api';
import { settleWithin } from './closing.js';

export const SMOKE_FLAG = '--smoke';

const REQUIRED_NODES = ['chef-core/notify', 'chef-core/set-title', 'chef-core/wait', 'chef-core/write-file'];

const STEP_TIMEOUT_MS = 30_000;

export interface SmokeDeps {
  version: string;
  start(): Promise<Pick<RunningCore, 'url' | 'close'>>;
  fetch: typeof fetch;
  runCli(apiUrl: string): Promise<string>;
}

interface SmokeResult {
  ok: boolean;
  line: string;
}

export async function runSmoke(deps: SmokeDeps): Promise<SmokeResult> {
  let step = 'engine';
  let core: Awaited<ReturnType<SmokeDeps['start']>> | undefined;
  try {
    core = await deps.start();
    const { url } = core;
    const get = async (path: string) => {
      const response = await deps.fetch(url + path, { signal: AbortSignal.timeout(STEP_TIMEOUT_MS) });
      if (!response.ok) throw new Error(`GET ${path} answered ${response.status}`);
      return response;
    };

    step = 'health';
    const health = (await (await get('/api/health')).json()) as { ok?: boolean; version?: string };
    if (health?.ok !== true || health.version !== deps.version)
      throw new Error(`expected version ${deps.version}, got ${JSON.stringify(health)}`);

    step = 'view';
    const type = (await get('/')).headers.get('content-type') ?? '';
    if (!type.startsWith('text/html')) throw new Error(`expected HTML, got ${type}`);

    step = 'plugins';
    checkPlugins(await (await get('/api/plugins')).json());

    step = 'cli';
    const printed = (await deps.runCli(url)).trim();
    if (printed !== '[]') throw new Error(`printed ${JSON.stringify(printed)}`);
    return { ok: true, line: `SMOKE OK ${deps.version}` };
  } catch (error) {
    return fail(step, error);
  } finally {
    if (core) await settleWithin(core.close(), STEP_TIMEOUT_MS);
  }
}

function checkPlugins(body: unknown) {
  if (!Array.isArray(body)) throw new Error(`expected a list, got ${JSON.stringify(body)}`);
  const extra = body.find((plugin) => plugin.builtin && plugin.id !== 'chef-core');
  if (extra) throw new Error('unexpected builtin plugin ' + extra.id);
  const plugin = (body as Partial<PluginInfo>[]).find((item) => item.builtin && item.id === 'chef-core');
  if (!plugin) throw new Error('plugin chef-core is missing');
  if (plugin.error) throw new Error('plugin chef-core failed: ' + plugin.error);
  for (const use of REQUIRED_NODES) {
    if (!plugin.nodes?.some((node) => node.use === use)) throw new Error('Missing node ' + use);
  }
  if (!plugin.sources?.some((source) => source.use === 'chef-core/files'))
    throw new Error('Missing source chef-core/files');
}

function fail(step: string, error: unknown): SmokeResult {
  const reason = (error instanceof Error ? error.message : String(error)).replace(/\s*\n\s*/g, ' ').trim();
  return { ok: false, line: `SMOKE FAIL ${step}: ${reason}` };
}

export function cliCommand(home: string, platform: NodeJS.Platform): { file: string; args: string[]; shell: boolean } {
  if (platform === 'win32') {
    // .cmd files cannot be executed without a shell, and shells concatenate arguments, so paths containing spaces
    // must be enclosed in quotes.
    const cmd = win32.join(home, 'bin', 'yes-chef.cmd');
    return { file: `"${cmd}"`, args: ['workflows'], shell: true };
  }
  return { file: posix.join(home, 'bin', 'yes-chef'), args: ['workflows'], shell: false };
}

export function cliRunner(home: string) {
  const { file, args, shell } = cliCommand(home, process.platform);
  return async (apiUrl: string) => {
    const env = { ...process.env, YES_CHEF_HOME: home, YES_CHEF_API_URL: apiUrl };
    return (await promisify(execFile)(file, args, { shell, env, timeout: STEP_TIMEOUT_MS })).stdout;
  };
}
