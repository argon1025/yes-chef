import path from 'node:path';
import { API_URL_ENV, CHAT_ID_ENV, RUN_ID_ENV, RUN_KIND_ENV } from '../agents/node-cli.js';

interface NodeEnvOptions {
  run?: string;
  runKind?: 'task' | 'list';
  chat?: string;
  apiUrl: string;
  cliBinDir: string;
  processEnv?: NodeJS.ProcessEnv;
  delimiter?: string;
}

/**
 * Environment variables that let an agent process call the engine: the API address and the ID of the node run or
 * assistant conversation. The CLI folder goes first on PATH so `yes-chef` works without installation.
 */
export function nodeEnv(options: NodeEnvOptions): Record<string, string> {
  const processEnv = options.processEnv ?? process.env;
  const delimiter = options.delimiter ?? path.delimiter;
  // Windows does not distinguish between uppercase and lowercase in environment variable names and typically uses
  // `Path`. Adding another name could cause uncertainty about which one will be used by child processes.
  const key = Object.keys(processEnv).find((name) => name.toUpperCase() === 'PATH') ?? 'PATH';
  const current = processEnv[key];
  const env: Record<string, string> = {
    [API_URL_ENV]: options.apiUrl,
    // If only a delimiter remains at the end, the POSIX shell will read the current directory as PATH, so it will
    // not append it.
    [key]: current ? `${options.cliBinDir}${delimiter}${current}` : options.cliBinDir,
  };
  if (options.run !== undefined) {
    env[RUN_ID_ENV] = options.run;
    env[RUN_KIND_ENV] = options.runKind ?? 'task';
  }
  if (options.chat !== undefined) env[CHAT_ID_ENV] = options.chat;
  return env;
}
