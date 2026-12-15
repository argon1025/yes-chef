/**
 * Runs only the workflow engine without Electron. Use this during development (`pnpm dev`) or when viewing the
 * interface in a browser. Whether running as tsx from `src/` or from the built `dist/`, the depth of the path remains
 * the same.
 */
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { startCore } from './core.js';

const here = (path: string) => fileURLToPath(new URL(path, import.meta.url));

const { version } = JSON.parse(readFileSync(here('../package.json'), 'utf8')) as { version: string };
const dev = process.env['YES_CHEF_DEV'] === '1';
// During development, the screen is served by the Vite development server.
const viewDir = here('../../view/dist');
const cliEntry = here('../../cli/dist/main.js');
if (!existsSync(cliEntry)) {
  console.warn(`The CLI has not been built. Nodes cannot run yes-chef commands without ${cliEntry}.`);
}

const core = await startCore({ version, dev, cliEntry, ...(!dev && existsSync(viewDir) ? { viewDir } : {}) });
console.log(`yes-chef ${version} ${core.url}`);

let closing = false;
const stop = () => {
  if (closing) return;
  closing = true;
  void core.close().finally(() => process.exit(0));
};
process.once('SIGINT', stop);
process.once('SIGTERM', stop);
