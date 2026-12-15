import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { HOME_ENV } from './types.js';

export interface DataPaths {
  home: string;
  config: string;
  workflows: string;
  plugins: string;
  chats: string;
  bin: string;
}

export function resolveHome(env: NodeJS.ProcessEnv = process.env): string {
  return env[HOME_ENV] || join(homedir(), '.yes-chef');
}

export function dataPaths(home: string): DataPaths {
  const root = resolve(home);
  return {
    home: root,
    config: join(root, 'config.json'),
    workflows: join(root, 'workflows'),
    plugins: join(root, 'plugins'),
    chats: join(root, 'chats'),
    bin: join(root, 'bin'),
  };
}
