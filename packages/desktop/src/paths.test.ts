import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import builderConfig from '../electron-builder.ts';
import { RESOURCE_PLUGINS, appFiles } from './paths.js';

/** `packages/desktop` */
const desktopDir = fileURLToPath(new URL('..', import.meta.url));

describe('appFiles', () => {
  it('finds CLI, screen, and default plugins from actual files under Resources in installed app', () => {
    const resources = join(
      '/Applications',
      'Yes Chef.app',
      'Contents',
      'Resources',
    );
    const files = appFiles({
      packaged: true,
      resourcesPath: resources,
      bundleDir: join(resources, 'app.asar'),
    });

    expect(files).toEqual({
      cliEntry: join(resources, 'cli', 'dist', 'main.js'),
      viewDir: join(resources, 'view'),
      builtinPluginsDir: join(resources, 'plugins'),
      a2uiCatalog: join(
        resources,
        'app.asar',
        'assets',
        'a2ui-basic-catalog.json',
      ),
    });
  });

  it("uses adjacent package's build output when launched from repository", () => {
    const packages = join('/repo', 'packages');
    const files = appFiles({
      packaged: false,
      resourcesPath: '/electron/Resources',
      bundleDir: join(packages, 'desktop', 'dist'),
    });

    expect(files).toEqual({
      cliEntry: join(packages, 'cli', 'dist', 'main.js'),
      viewDir: join(packages, 'view', 'dist'),
      // In the bundled main.js, core cannot locate the default plugins based on its own location, so it passes
      // through the repository's folder path.
      builtinPluginsDir: join(packages, 'core', 'plugins'),
      a2uiCatalog: join(
        packages,
        'desktop',
        'dist',
        'assets',
        'a2ui-basic-catalog.json',
      ),
    });
  });

  it('finds core plugin in default plugin folder pointed by repository launch', () => {
    const { builtinPluginsDir } = appFiles({
      packaged: false,
      resourcesPath: '/electron/Resources',
      bundleDir: join(desktopDir, 'dist'),
    });

    expect(
      existsSync(join(builtinPluginsDir, 'chef-core', 'package.json')),
    ).toBe(true);
  });
});

describe('sets packaging configuration (electron-builder)', () => {
  it('copies only chef-core to Resources', () => {
    const entries = [builderConfig.extraResources ?? []].flat();
    const plugins = entries.find(
      (entry) => typeof entry === 'object' && entry.to === RESOURCE_PLUGINS,
    );
    const dev = appFiles({
      packaged: false,
      resourcesPath: '/electron/Resources',
      bundleDir: join(desktopDir, 'dist'),
    });

    expect(plugins).toBeDefined();
    if (typeof plugins !== 'object') return;
    // electron-builder uses the "from" path relative to this package's folder.
    expect(resolve(desktopDir, plugins.from ?? '')).toBe(dev.builtinPluginsDir);
    expect(plugins.filter).toEqual(['chef-core/**/*']);
    expect(entries).not.toContainEqual(
      expect.objectContaining({ from: 'dist/plugins' }),
    );
  });
});
