import { accessSync, constants, statSync } from 'node:fs';
import { delimiter, join } from 'node:path';
import { AgentUnavailableError } from './adapter.js';
import { nodeCli } from './node-cli.js';

export type Env = Record<string, string | undefined>;

/** Windows treats PATH as `Path` and is case-insensitive regarding the name. */
const isPathKey = (key: string) => key.toUpperCase() === 'PATH';
const executionKeys = new Set<string>(Object.values(nodeCli.scope));

/**
 * Adds the node's environment variables on top of the process environment variables. If both `Path` and `PATH`
 * remain, the child process cannot determine which one to use. thus, removes the earlier one and adds the new
 * one.
 */
export function mergeEnv(base: Env, extra: Record<string, string>): Env {
  const env = { ...base };
  // Do not inherit another run or chat when the app was started by an agent.
  for (const key of Object.keys(env)) if (executionKeys.has(key.toUpperCase())) delete env[key];
  for (const [key, value] of Object.entries(extra)) {
    if (isPathKey(key)) {
      for (const existing of Object.keys(env)) {
        if (isPathKey(existing)) delete env[existing];
      }
    }
    env[key] = value;
  }
  return env;
}

/**
 * Finds the CLI the user installed on PATH. No shell is involved, so Windows needs the .exe instead of a .cmd
 * wrapper.
 */
export function requireExecutable(command: string, env: Env): string {
  const name = process.platform === 'win32' ? command + '.exe' : command;
  const pathValue = Object.entries(env).find(([key]) => isPathKey(key))?.[1];
  for (const dir of (pathValue ?? '').split(delimiter)) {
    if (!dir) continue;
    const candidate = join(dir, name);
    try {
      if (!statSync(candidate).isFile()) continue;
      accessSync(candidate, constants.X_OK);
      return candidate;
    } catch {
      // Checks the following folder.
    }
  }
  throw new AgentUnavailableError(`Could not find the ${command} executable`, 'not-installed');
}
