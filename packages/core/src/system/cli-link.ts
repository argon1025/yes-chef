import { execFile } from 'node:child_process';
import { lstat, readlink, symlink, unlink } from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { diagnostic, errorMessage } from '../errors.js';
import { shellPath } from './cli-bin.js';
import type { CliLinkStatus } from './types.js';

interface CliLinkOptions {
  platform: NodeJS.Platform;
  /** The folder containing the `yes-chef` executable. */
  binDir: string;
  /** Links to the binary in macOS and Linux systems. Default is `/usr/local/bin`. */
  linkDir?: string;
  /** A function that runs in PowerShell on Windows and returns output through standard output. */
  exec?: (file: string, args: string[]) => Promise<string>;
}

/** Uses the same path comparison for both installation and query operations. */
export function createCliLink(options: CliLinkOptions) {
  const check = options.platform === 'win32' ? windowsPath : posixLink;
  return { status: () => check(options, false), link: () => check(options, true) };
}

async function posixLink(
  { binDir, linkDir = '/usr/local/bin' }: CliLinkOptions,
  install: boolean,
): Promise<CliLinkStatus> {
  const source = join(binDir, 'yes-chef');
  const target = join(linkDir, 'yes-chef');
  const linked = (await readlink(target).catch(() => null)) === source;
  if (linked || !install) return { linked, target };

  try {
    const existing = await lstat(target).catch(() => null);
    if (existing && !existing.isSymbolicLink()) {
      return {
        linked: false,
        target,
        error: diagnostic('CLI_TARGET_EXISTS', `${target} already exists and is not a link`, { target }),
      };
    }
    if (existing) await unlink(target);
    await symlink(source, target);
    return { linked: true, target };
  } catch (error) {
    const manual = `sudo mkdir -p ${shellPath(linkDir)} && sudo ln -sf ${shellPath(source)} ${shellPath(target)}`;
    return { linked: false, target, manual, error: diagnostic('CLI_LINK_FAILED', errorMessage(error), { target }) };
  }
}

const run = promisify(execFile);

async function powershell(file: string, args: string[]) {
  const { stdout } = await run(file, args, { windowsHide: true });
  return stdout;
}

function normalize(dir: string) {
  return dir
    .trim()
    .replace(/[\\/]+$/, '')
    .toLowerCase();
}

async function windowsPath(
  { binDir: target, exec = powershell }: CliLinkOptions,
  install: boolean,
): Promise<CliLinkStatus> {
  const ps = (script: string) => exec('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script]);
  const read = async () =>
    (await ps("[Environment]::GetEnvironmentVariable('Path','User')"))
      .trim()
      .split(';')
      .filter((entry) => entry.trim());
  const has = (entries: string[]) => entries.some((entry) => normalize(entry) === normalize(target));

  try {
    const entries = await read();
    const linked = has(entries);
    if (linked || !install) return { linked, target };
    // Avoids using `setx` because it truncates at 1024 characters.
    const value = [...entries, target].join(';').replaceAll("'", "''");
    await ps(`[Environment]::SetEnvironmentVariable('Path','${value}','User')`);
    return { linked: has(await read()), target };
  } catch (error) {
    return { linked: false, target, error: diagnostic('CLI_LINK_FAILED', errorMessage(error), { target }) };
  }
}
