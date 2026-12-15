import type { PluginModule, PluginNodeDef, PluginSourceDef } from './contract.js';
import type { Language } from '../languages.js';
export type * from './contract.js';

export const PLUGIN_API_VERSION = 1;

export const DEFAULT_POLL_INTERVAL_SECONDS = 5;

export const MIN_POLL_INTERVAL_SECONDS = 1;

export const CORE_PLUGIN_ID = 'chef-core';

export interface PluginMeta {
  id: string;
  builtin: boolean;
  market?: string;
  name: string;
  description?: string;
  version?: string;
  author?: string;
  homepage?: string;
  license?: string;
}

export type NlsMessages = ReadonlyMap<string, string>;

export type PluginNls = { base?: NlsMessages } & { [L in Language]?: NlsMessages };

export interface LoadedPlugin extends PluginMeta, Required<PluginModule> {
  error?: string;
  nls?: PluginNls;
}

export interface Found<T> {
  plugin: LoadedPlugin;
  name: string;
  def: T;
}

export type IconPart = { kind: 'node' | 'source'; name: string };
export type PluginIcon = { type: 'image/svg+xml' | 'image/png'; bytes: Uint8Array<ArrayBuffer> };

export type ReadIcon = (id: string, part?: IconPart) => Promise<PluginIcon | null>;

export interface PluginRepo {
  manager?: PluginManager;
  load(): Promise<void>;
  list(): LoadedPlugin[];
  get(id: string): LoadedPlugin | null;
  node(use: string): Found<PluginNodeDef> | null;
  source(use: string): Found<PluginSourceDef> | null;
  /** Checks if a different icon is specified for the node source compared to the plugin. */
  hasIcon(id: string, part?: IconPart): boolean;
  readIcon: ReadIcon;
}

export interface PluginMarket {
  id: string;
  name: string;
  nameEn?: string;
  url: string;
}

export interface MarketPlugin {
  id: string;
  version: string;
  supported: boolean;
  name: Record<Language, string>;
  description: Record<Language, string>;
  icon: string;
}

export interface MarketCatalog {
  revision: string;
  plugins: MarketPlugin[];
}

export type PluginChange =
  | { action: 'install' | 'update'; market: string; id: string; version: string; revision: string }
  | { action: 'remove'; market: string; id: string; version: string };

export interface MarketPackage {
  market: string;
  files: Map<string, Uint8Array>;
}

export interface PluginManager {
  markets: readonly PluginMarket[];
  browse(market: string): Promise<MarketCatalog>;
  download(request: Exclude<PluginChange, { action: 'remove' }>): Promise<MarketPackage>;
  replace(id: string, pack: MarketPackage | null, check: (next: LoadedPlugin | null) => void): Promise<void>;
}

export class MarketError extends Error {}
