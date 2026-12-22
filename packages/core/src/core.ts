/**
 * Wire the stores, agent adapters, workflow engine, and local API together. The host injects OS services such as
 * `osNotify` so Core can run without Electron.
 */
import { buildConfig } from './build-config.generated.js';
import { configuredMarkets } from './plugins/market-config.js';
import { mkdir } from 'node:fs/promises';
import { createA2uiProcessor } from './a2ui/processor.js';
import { a2uiCatalog } from './a2ui/catalog.js';
import type { AgentAdapter } from './agents/adapter.js';
import { createClaudeAdapter } from './agents/claude/adapter.js';
import { createCodexAdapter } from './agents/codex/adapter.js';
import { createConfigStore } from './config/config-store.js';
import { dataPaths, resolveHome } from './config/paths.js';
import { createEngine } from './engine/engine.js';
import { randomId } from './engine/ids.js';
import type { Engine } from './engine/ports.js';
import { createApp } from './http/app.js';
import { serveApp } from './http/server.js';
import type { OsNotify } from './nodes/types.js';
import { createPluginRepo, defaultBuiltinDir } from './plugins/repo.js';
import { plainSecretBox } from './profiles/secret-box.js';
import { createProfileStore } from './profiles/store.js';
import type { SecretBox } from './profiles/types.js';
import { createChatStore } from './store/chat-store.js';
import { createListStore } from './store/list-store.js';
import { createPluginDataStore } from './store/plugin-data.js';
import { parseDefinition } from './workflow/schema.js';
import { createTaskStore } from './store/task-store.js';
import { createSystem, writeCliBin } from './system/index.js';
import { checkCron, createCronScheduler } from './triggers/scheduler.js';
import { createWorkflowRepo } from './workflow/repo.js';
import { validateWorkflow } from './workflow/validate.js';

export interface CoreOptions {
  /** Data folder path. Defaults to `YES_CHEF_HOME`, then to `.yes-chef` in the home directory. */
  home?: string;
  /** Application version. Used for update checks and in the `/api/health` endpoint. */
  version: string;
  /** Port to accept incoming requests. Defaults to the port configured, or if 0, the OS selects one. */
  port?: number;
  /** Accepts requests originating from the Vite development server during development mode. */
  dev?: boolean;
  /** Folder containing the built UI files. */
  viewDir?: string;
  /** CLI entry point (`cli/dist/main.js`). The `yes-chef` command inside a node executes this file. */
  cliEntry: string;
  /** Node used to run the CLI. If not specified, it is the current process's executable file. */
  nodePath?: string;
  /** Returns true if `nodePath` is Electron. */
  runAsNode?: boolean;
  /** OS notification. If not available, only sends screen notifications. */
  osNotify?: OsNotify;
  /**
   * A2UI core component catalog file. If not provided, looks inside the `@a2ui/web_core` package. Used by
   * standalone apps (desktop) that bundle dependencies and distribute the file separately.
   */
  a2uiBasicCatalog?: string;
  /** Replaces the whole adapter list. Defaults to the built-in Claude and Codex adapters. */
  adapters?: readonly AgentAdapter[];
  /** Fetch used for update checks. */
  fetch?: typeof globalThis.fetch;
  /**
   * Encrypts secrets in plugin profiles. Desktop passes a box backed by Electron's `safeStorage`. Defaults to plain
   * text (`plainSecretBox()`).
   */
  secretBox?: SecretBox;
  /**
   * Directory containing the default built-in plugins. If not provided, defaults to the `plugins` directory
   * within this package (`defaultBuiltinDir()`). If null, no default plugins are loaded. This is the directory
   * where a bundled app may have copied the plugins.
   */
  builtinPluginsDir?: string | null;
}

export interface RunningCore {
  port: number;
  /** Address called by the UI and CLI. */
  url: string;
  engine: Engine;
  close(): Promise<void>;
}

// Created each time it is called to prevent sharing model cache and session between different engines.
export function createBuiltinAdapters({
  cliEntry,
  nodePath,
  runAsNode,
}: Pick<CoreOptions, 'cliEntry' | 'nodePath' | 'runAsNode'>): AgentAdapter[] {
  return [createClaudeAdapter(), createCodexAdapter({ cliEntry, nodePath, runAsNode })];
}

export async function startCore(options: CoreOptions): Promise<RunningCore> {
  const paths = dataPaths(options.home ?? resolveHome());
  const config = await createConfigStore(paths.config);
  let port = options.port ?? config.get().port;
  const url = () => `http://127.0.0.1:${port}`;

  const system = createSystem({ version: options.version, binDir: paths.bin, a2uiCatalog, fetch: options.fetch });
  // Create the user plugin folder at startup so users can find it from Settings. Each plugin keeps its code in
  // `{plugin ID}/package/`. Profiles and `store.json` sit beside `package/`, so replacing the code keeps them.
  await mkdir(paths.plugins, { recursive: true });
  const override = process.env.YES_CHEF_PLUGIN_MARKETS;
  const plugins = createPluginRepo({
    builtinDir: options.builtinPluginsDir === undefined ? defaultBuiltinDir() : options.builtinPluginsDir,
    userDir: paths.plugins,
    marketStore: override === undefined ? config.markets : undefined,
    markets: configuredMarkets(buildConfig.markets, override),
  });
  const profiles = createProfileStore({
    dir: paths.plugins,
    box: options.secretBox ?? plainSecretBox(),
    newId: () => randomId('profile'),
  });

  const engine = createEngine({
    system: system.api,
    config,
    workflows: createWorkflowRepo(paths.workflows),
    plugins,
    profiles,
    pluginDir: paths.plugins,
    // Tasks and trigger lists are stored in the folder of their workflow.
    tasks: createTaskStore({ parseDefinition, workflowsDir: paths.workflows }),
    // Assistant conversations are not part of workflows and are stored in the data folder's `chats/` directory.
    chats: createChatStore({ dir: paths.chats }),
    lists: createListStore(paths.workflows),
    pluginData: createPluginDataStore({ dir: paths.plugins }),
    adapters: options.adapters ?? createBuiltinAdapters(options),
    a2ui: createA2uiProcessor({ basicCatalogPath: options.a2uiBasicCatalog }),
    osNotify: options.osNotify,
    cliBinDir: paths.bin,
    apiUrl: url,
    validate: validateWorkflow,
    checkCron,
    createCron: createCronScheduler,
  });

  const ready = Promise.withResolvers<void>();
  // Since a plugin can't be started without a pending request, we hold the rejection here to avoid processing
  // unrequested requests.
  ready.promise.catch(() => undefined);
  const app = createApp({ engine, port: () => port, dev: options.dev, viewDir: options.viewDir, ready: ready.promise });

  // Open the port first. If the app is already running in the same data folder, pause here. Do not switch the
  // running task to a stop if it was started later.
  const server = await serveApp(app, port);
  port = server.port;
  try {
    await writeCliBin({
      binDir: paths.bin,
      nodePath: options.nodePath ?? process.execPath,
      cliEntry: options.cliEntry,
      runAsNode: options.runAsNode ?? false,
    });
    // After reading the plugin and plugin profile, start the workflow engine. Re-evaluate tasks and verify
    // definitions only when checking the interval. however, the engine must be able to locate plugins immediately
    // upon startup, including from incoming requests and cron jobs.
    await loadPlugins(plugins);
    await profiles.load();
    await engine.start();
  } catch (error) {
    ready.reject(error);
    await server.close();
    throw error;
  }
  ready.resolve();
  system.start((version) => engine.notify({ kind: 'update', version }));

  return {
    port,
    url: url(),
    engine,
    async close() {
      system.stop();
      await server.close();
      await engine.stop();
    },
  };
}

/**
 * Read the plugin. If a plugin cannot be read, the repository will retain an error for that plugin, so the app
 * will still start. If reading the folder fails, the app will start without the plugin, leaving it for the
 * settings screen to re-read.
 */
async function loadPlugins(plugins: { load(): Promise<void> }): Promise<void> {
  try {
    await plugins.load();
  } catch (error) {
    console.error('Could not load the plugin.', error);
  }
}
