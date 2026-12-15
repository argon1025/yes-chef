import type { Language } from '../languages.js';

export interface WorkflowGroup {
  name: string;
  workflows: string[];
}

export interface AppConfig {
  port: number;
  language: Language;
  theme: string;
  workflowGroups: WorkflowGroup[];
  a2ui: boolean;
  maxConcurrentAgents: number;
}

export const HOME_ENV = 'YES_CHEF_HOME';
export const RUN_ID_ENV = 'YES_CHEF_RUN_ID';
export const API_URL_ENV = 'YES_CHEF_API_URL';
export const CHAT_ID_ENV = 'YES_CHEF_CHAT_ID';

export interface ConfigStore {
  get(): AppConfig;
  update(patch: Partial<AppConfig>): Promise<AppConfig>;
}

export class ConfigError extends Error {
  constructor(
    readonly key: keyof AppConfig,
    message: string,
  ) {
    super(message);
    this.name = 'ConfigError';
  }
}
