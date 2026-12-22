import type { Diagnostic } from '../errors.js';
import type { EngineApi, PluginApi, RequestOrigin } from './types.js';
import type { SystemApi } from '../system/types.js';
import type { A2uiProcessor } from '../a2ui/types.js';
import type { AgentAdapter } from '../agents/adapter.js';
import type { ConfigStore } from '../config/types.js';
import type { Notification, OsNotify } from '../nodes/types.js';
import type { JsonObject } from '../json.js';
import type { PluginRepo, PluginNodeDef, PluginSourceDef, PluginStore } from '../plugins/types.js';
import type { ProfileStore } from '../profiles/types.js';
import type { ChatStore, ListStore, PluginDataStore, TaskStore } from '../store/types.js';
import type { CreateCronScheduler } from '../triggers/types.js';
import type { ValidateContext, ValidateWorkflow, WorkflowRepo } from '../workflow/types.js';
import type { IdKind } from './ids.js';

// Execution and termination are managed by the host. Each function's input ports are passed to HTTP routes only.
export interface Engine extends EngineApi {
  /** Send host notifications through the same stream and OS delivery as task notifications. */
  notify(notification: Notification): void;
  start(): Promise<void>;
  /**
   * After completing the ongoing process and response verification, finalizes the deferred write (including
   * plugin repository).
   */
  stop(): Promise<void>;
  /** Waits until both ongoing processing and deferred writes are complete. This is executed during testing. */
  idle(): Promise<void>;
}

// Notifies the assembly only for the saved target. The service does not need to know which chat leaves which
// record.
export type OnSave<T> = (origin: RequestOrigin | undefined, saved: T, created: boolean) => void;

// The runner receives only the repository of the queried plugin and the selected profile.
type PluginLookup<T> = (
  use: string,
) => {
  def: T;
  store(): PluginStore;
  profile(id?: string): { ok: true; profile?: JsonObject } | { ok: false; error: Diagnostic };
} | null;

export interface InstalledPlugins {
  api: PluginApi;
  pluginNode: PluginLookup<PluginNodeDef>;
  pluginSource: PluginLookup<PluginSourceDef>;
  pluginRules(): Pick<ValidateContext, 'pluginNodes' | 'pluginSources' | 'profiles'>;
}

// Engine assembly dependency. Separates HTTP command and retrieval contracts from the engine.
export interface EngineDeps {
  system: SystemApi;
  config: ConfigStore;
  workflows: WorkflowRepo;
  plugins: PluginRepo;
  profiles: ProfileStore;
  pluginDir: string;
  tasks: TaskStore;
  chats: ChatStore;
  lists: ListStore;
  pluginData: PluginDataStore;
  adapters: readonly AgentAdapter[];
  a2ui: A2uiProcessor;
  osNotify?: OsNotify;
  /** The folder containing the `yes-chef` executable. Prepends it to the agent process's PATH. */
  cliBinDir: string;
  apiUrl: () => string;
  now?: () => Date;
  newId?: (kind: IdKind) => string;
  validate: ValidateWorkflow;
  /** Returns null if the cron expression is valid. Otherwise returns the reason. */
  checkCron: (expression: string) => string | null;
  createCron: CreateCronScheduler;
  /** Leaves an error that cannot be returned to the requester. Otherwise uses `console.error`. */
  log?: (message: string, error?: unknown) => void;
}
