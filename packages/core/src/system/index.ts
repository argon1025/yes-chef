import { buildConfig } from '../build-config.generated.js';
import { createCliLink } from './cli-link.js';
import type { SystemApi } from './types.js';
import { createUpdateChecker } from './update.js';

export { writeCliBin } from './cli-bin.js';

interface SystemOptions {
  version: string;
  binDir: string;
  a2uiCatalog: () => unknown;
  platform?: NodeJS.Platform;
  fetch?: typeof globalThis.fetch;
}

export function createSystem(options: SystemOptions) {
  const updates = createUpdateChecker({ current: options.version, repo: buildConfig.repository, fetch: options.fetch });
  const cli = createCliLink({ platform: options.platform ?? process.platform, binDir: options.binDir });

  const api: SystemApi = {
    version: options.version,
    update: updates.get,
    cliLink: cli.status,
    linkCli: cli.link,
    a2uiCatalog: options.a2uiCatalog,
  };
  return { api, start: updates.start, stop: updates.stop };
}
