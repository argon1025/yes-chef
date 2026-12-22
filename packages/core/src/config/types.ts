import type { Language } from '../languages.js';

export interface WorkflowGroup {
  name: string;
  color?: string;
  workflows: string[];
}

export interface AppConfig {
  port: number;
  language: Language;
  theme: string;
  workflowGroups: WorkflowGroup[];
  workflowOrder: string[];
  a2ui: boolean;
  maxConcurrentAgents: number;
}

export const HOME_ENV = 'YES_CHEF_HOME';

export interface ConfigStore {
  get(): AppConfig;
  update(patch: Partial<AppConfig>): Promise<AppConfig>;
  forgetWorkflow(id: string): Promise<AppConfig | undefined>;
}
