/**
 * electron-builder configuration. Reads `pnpm pack` (opening app without installation) and `pnpm dist`
 * (installation files). The app folder is located in `dist/` (from `scripts/build.ts`), and CLI, UI, and core
 * plugins copy files from adjacent packages into the Resources directory.
 */
import type { Configuration } from 'electron-builder';
import { APP_ID, PRODUCT_NAME } from './src/app-info.ts';
import { buildConfig } from './src/build-config.generated.ts';
import { RESOURCE_CLI, RESOURCE_PLUGINS, RESOURCE_VIEW } from './src/paths.ts';

const config: Configuration = {
  appId: APP_ID,
  productName: PRODUCT_NAME,
  directories: {
    // The `dist/package.json` has no dependencies. All are bundled into the main.js file.
    app: 'dist',
    output: 'release',
    // Source icons. Generated from the screen logo using `pnpm icon` (in `scripts/icon.ts`).
    buildResources: 'build',
  },
  // All dependencies are bundled into main.js, so we do not install, rebuild, or copy node_modules. Returning
  // false tells electron-builder to handle node_modules externally. Without this, the app will fail to find files
  // in the dist/ folder and instead will include the entire dependency tree (@yes-chef/core) down to the Claude
  // Code executable (approximately 400MB).
  beforeBuild: async () => false,
  files: ['**/*', '!LICENSES.main.txt'],
  extraResources: [
    { from: '../../LICENSE', to: 'LICENSE.yes-chef.txt' },
    { from: '../../THIRD_PARTY_NOTICES.md', to: 'THIRD_PARTY_NOTICES.md' },
    { from: 'dist/LICENSES.main.txt', to: 'LICENSES.main.txt' },
    // The CLI runs in a separate process, where the app's executable is launched via Node.js, so it is placed as a
    // regular file outside the asar archive. The dist/ files are ESM and read version information from
    // ../package.json, so the package.json file is included alongside them.
    { from: '../cli', to: RESOURCE_CLI, filter: ['package.json', 'dist/**/*'] },
    // The interface is outside of the asar since the workflow engine exports files as a stream.
    { from: '../view/dist', to: RESOURCE_VIEW },
    { from: '../core/plugins', to: RESOURCE_PLUGINS, filter: ['chef-core/**/*'] },
  ],
  mac: {
    target: ['dmg', 'zip'],
    category: 'public.app-category.developer-tools',
    // Ad-hoc signed without a certificate or notarization, so the OS still warns on first launch. `null` would skip
    // signing and leave Electron's bundle signature invalid, which macOS reports as a damaged app once downloaded.
    identity: '-',
    // Library validation under the hardened runtime rejects ad-hoc signed frameworks.
    hardenedRuntime: false,
    notarize: false,
    icon: 'build/icon.png',
  },
  win: { target: ['nsis'], icon: 'build/icon.png' },
  // Both pack and dist are executed with --publish never.
  publish: buildConfig.publish,
};

export default config;
