/**
 * Login shell's PATH (macOS, Linux). Apps launched from Finder or Dock inherit only the default PATH, such as
 * `/usr/bin:/bin:/usr/sbin:/sbin`, which means agents and scripts can't locate user-installed tools like
 * `claude`, `node`, or `git`.
 */
import { spawn } from 'node:child_process';
import { userInfo } from 'node:os';

export const PATH_START = '__YES_CHEF_PATH_START__';
export const PATH_END = '__YES_CHEF_PATH_END__';

/**
 * Use an interactive login shell to load both `.zprofile` and `.zshrc`. Print PATH between markers to separate it
 * from startup messages. Fish also joins `"$PATH"` entries with colons.
 */
export const SHELL_ARGS = ['-ilc', `printf '%s%s%s' '${PATH_START}' "$PATH" '${PATH_END}'`];

const SHELL_TIMEOUT_MS = 5000;

type RunShell = (shell: string, args: string[]) => Promise<string>;

export function parseShellPath(output: string): string | null {
  const start = output.indexOf(PATH_START);
  if (start === -1) return null;
  const from = start + PATH_START.length;
  const end = output.indexOf(PATH_END, from);
  if (end === -1) return null;
  const path = output.slice(from, end).trim();
  return path === '' ? null : path;
}

export function mergePath(shellPath: string, current: string | undefined): string {
  const entries = [...shellPath.split(':'), ...(current ?? '').split(':')];
  return [...new Set(entries.filter((entry) => entry !== ''))].join(':');
}

export function loginShell(env: NodeJS.ProcessEnv = process.env): string {
  if (env['SHELL']) return env['SHELL'];
  try {
    return userInfo().shell || '/bin/sh';
  } catch {
    return '/bin/sh';
  }
}

export async function readLoginShellPath(shell: string, run: RunShell = runShell): Promise<string | null> {
  try {
    return parseShellPath(await run(shell, SHELL_ARGS));
  } catch {
    return null;
  }
}

/**
 * Spawns a shell to collect standard output. Responds immediately upon seeing a termination signal. Does not wait
 * for background processes spawned by the shell to finish. For interactive shells, which ignore SIGTERM, sends
 * SIGKILL to terminate them.
 */
export function runShell(shell: string, args: string[], timeoutMs = SHELL_TIMEOUT_MS): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn(shell, args, {
      stdio: ['ignore', 'pipe', 'ignore'],
      // Prevents oh-my-zsh from pausing to ask for updates.
      env: { ...process.env, DISABLE_AUTO_UPDATE: 'true' },
    });
    let output = '';
    let settled = false;
    const finish = (error?: Error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (child.exitCode === null && child.signalCode === null) {
        child.kill('SIGKILL');
      }
      if (error) reject(error);
      else resolve(output);
    };
    const timer = setTimeout(() => finish(new Error(`${shell} did not respond within ${timeoutMs}ms`)), timeoutMs);

    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (chunk: string) => {
      output += chunk;
      if (output.includes(PATH_END)) finish();
    });
    child.on('error', finish);
    child.on('close', () => finish());
  });
}
