import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { HOME_ENV } from './constants.js';

/**
 * Read the API port from app settings. Return undefined to use the default if the file or value is missing or
 * invalid.
 */
export function readConfigPort(env: Record<string, string | undefined>): number | undefined {
  const home = env[HOME_ENV] || join(homedir(), '.yes-chef');
  try {
    const config: unknown = JSON.parse(readFileSync(join(home, 'config.json'), 'utf8'));
    const port = (config as { port?: unknown } | null)?.port;
    return typeof port === 'number' && Number.isInteger(port) && port >= 1024 && port <= 65535 ? port : undefined;
  } catch {
    return undefined;
  }
}
