import type { CronPeriod, Language } from '@yes-chef/core/api';
import type { TaskFilter } from './client';

export const queryKeys = {
  health: ['health'] as const,
  config: ['config'] as const,
  agents: ['agents'] as const,
  agentUsage: { all: ['agent-usage'] as const, detail: (id: string) => ['agent-usage', id] as const },
  plugins: ['plugins'] as const,
  pluginList: (language?: Language) => ['plugins', language ?? null] as const,
  markets: ['plugin-markets'] as const,
  marketSettings: ['plugin-markets', 'settings'] as const,
  catalog: (market: string) => ['plugin-markets', 'catalog', market] as const,
  pluginFolder: ['plugin-folder'] as const,
  profiles: ['profiles'] as const,
  workflows: {
    all: ['workflows'] as const,
    list: ['workflows', 'list'] as const,
    detail: (id: string) => ['workflows', 'detail', id] as const,
    triggers: (id: string) => ['workflows', 'triggers', id] as const,
  },
  tasks: {
    all: ['tasks'] as const,
    lists: ['tasks', 'list'] as const,
    list: (filter: TaskFilter = {}) => ['tasks', 'list', filter] as const,
    details: ['tasks', 'detail'] as const,
    detail: (id: string) => ['tasks', 'detail', id] as const,
    events: (id: string) => ['tasks', 'events', id] as const,
  },
  chats: {
    all: ['chats'] as const,
    list: ['chats', 'list'] as const,
    detail: (id: string) => ['chats', 'detail', id] as const,
    events: (id: string) => ['chats', 'events', id] as const,
  },
  list: (workflow: string, trigger: string) => ['workflows', 'triggers', workflow, 'list', trigger] as const,
  cron: (workflow: string) => ['workflows', 'triggers', workflow, 'cron'] as const,
  cronPreview: (workflow: string, trigger: string, period: CronPeriod | null) =>
    ['workflows', 'triggers', workflow, 'preview', trigger, period] as const,
  update: ['update'] as const,
  cliLink: ['cli-link'] as const,
};
