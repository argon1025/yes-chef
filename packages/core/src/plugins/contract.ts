// The type received by the plugin when implemented or executed. Does not depend on loaders or file storage
// methods.
import type { JsonObject, JsonSchema, JsonValue } from '../json.js';

export interface PluginModule {
  profiles?: Record<string, ProfileTypeDef>;
  nodes?: Record<string, PluginNodeDef>;
  sources?: Record<string, PluginSourceDef>;
}

export type ProfileDetailDef =
  | { kind: 'label'; text: string }
  | {
      kind: 'button';
      text: string;
      success: string;
      failure: string;
      execute(args: { profile: JsonObject; signal: AbortSignal }): void | Promise<void>;
    };

export interface ProfileTypeDef {
  details?: Record<string, ProfileDetailDef>;
  name: string;
  description?: string;
  /**
   * The format of the plugin profile value. The top level is an object. For secret properties, use `{ "type":
   * "string", "format": "password" }`.
   */
  schema: JsonSchema;
}

export interface PluginPart {
  name: string;
  description?: string;
  icon?: string;
  profile?: string;
  output?: JsonSchema;
}
export interface PluginNodeDef extends PluginPart {
  input?: JsonSchema;
  execute(args: PluginNodeArgs, ctx: PluginContext): JsonValue | void | Promise<JsonValue | void>;
  poll?(args: PluginPollArgs, ctx: PluginContext): PluginPollResult | Promise<PluginPollResult>;
  pollIntervalSeconds?: number;
}

export interface PluginPollArgs {
  state: JsonValue;
  profile?: JsonObject;
}

export type PluginPollResult = { done: false } | { done: true; result?: JsonValue };

export interface PluginNodeArgs {
  input: JsonObject;
  profile?: JsonObject;
}

export interface PluginSourceDef extends PluginPart {
  params?: JsonSchema;
  items(args: PluginSourceArgs, ctx: PluginContext): PluginItem[] | Promise<PluginItem[]>;
}

export interface PluginSourceArgs {
  params: JsonObject;
  profile?: JsonObject;
}

export interface PluginItem {
  id: string | number;
  title?: string;
  data: JsonValue;
}

export interface PluginContext {
  signal: AbortSignal;
  task?: { id: string; workflow: string; workspace: string };
  /** Available to task nodes only. Creates the workflow's shared folder if needed and returns its absolute path. */
  prepareShared?(): Promise<string>;
  notify(notification: { title: string; body?: string }): Promise<void>;
  updateTask(patch: { title?: string }): Promise<void>;
  /**
   * Per-plugin key-value storage shared by nodes and data sources. Data persists across restarts. Writes after
   * completion or interruption still take effect. The file `{dataDir}/plugins/{pluginId}/store.json` is plaintext.
   * Never store secrets here. Keep credentials in profile fields marked `format: "password"` and use IDs for keys.
   * Store small values such as cursors here and large files in the workspace.
   */
  store: PluginStore;
}

export interface PluginStore {
  get(key: string): Promise<JsonValue | undefined>;
  set(key: string, value: JsonValue): Promise<void>;
  delete(key: string): Promise<void>;
}
