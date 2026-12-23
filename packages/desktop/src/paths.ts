// The build script also uses this path. CLI, screen, and default plugins are actual files outside of asar.
import { join } from 'node:path';

export const RESOURCE_CLI = 'cli';
export const RESOURCE_VIEW = 'view';
export const RESOURCE_PLUGINS = 'plugins';

interface AppFiles {
  cliEntry: string;
  viewDir: string;
  builtinPluginsDir: string;
}

export function appFiles(options: { packaged: boolean; resourcesPath: string; bundleDir: string }): AppFiles {
  const { packaged, resourcesPath, bundleDir } = options;
  const root = packaged ? resourcesPath : join(bundleDir, '..', '..');
  return {
    cliEntry: join(root, RESOURCE_CLI, 'dist', 'main.js'),
    viewDir: packaged ? join(root, RESOURCE_VIEW) : join(root, RESOURCE_VIEW, 'dist'),
    builtinPluginsDir: packaged ? join(root, RESOURCE_PLUGINS) : join(root, 'core', RESOURCE_PLUGINS),
  };
}
