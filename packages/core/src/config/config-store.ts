import { buildConfig } from '../build-config.generated.js';
import { DEFAULT_LANGUAGE, LANGUAGES } from '../languages.js';
import { jsonFile, writeFileAtomic } from '../files.js';
import { readFile } from 'node:fs/promises';
import { isObject } from '../json.js';
import { SerialQueue } from '../serial.js';
import { customMarkets } from '../plugins/market-config.js';
import type { MarketStore, MarketSource } from '../plugins/types.js';
import { CoreError, diagnostic, type Diagnostic } from '../errors.js';
import type { AppConfig, ConfigStore } from './types.js';

export const DEFAULT_CONFIG: AppConfig = {
  port: buildConfig.apiPort,
  language: DEFAULT_LANGUAGE,
  theme: 'dark',
  workflowGroups: [],
  workflowOrder: [],
  a2ui: true,
  maxConcurrentAgents: 3,
};

const nonBlank = (v: unknown): v is string => typeof v === 'string' && !!v.trim();
const integer = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v);

function validGroups(groups: unknown) {
  if (!Array.isArray(groups)) return false;
  const names = new Set<string>();
  const workflows = new Set<string>();
  for (const group of groups) {
    if (!isObject(group)) return false;
    const { name, workflows: ids, color } = group;
    if (color !== undefined && !nonBlank(color)) return false;
    if (!nonBlank(name) || name !== name.trim() || names.has(name) || !Array.isArray(ids)) return false;
    names.add(name);
    for (const id of ids) {
      if (!nonBlank(id) || workflows.has(id)) return false;
      workflows.add(id);
    }
  }
  return true;
}

type Rule = [validate: (value: unknown) => boolean, error: Diagnostic];
const rules: Record<keyof AppConfig, Rule> = {
  port: [
    (v) => integer(v) && v >= 1024 && v <= 65535,
    diagnostic('CONFIG_PORT', 'The port must be an integer between 1024 and 65535.', { key: 'port' }),
  ],
  language: [
    (v) => LANGUAGES.some((code) => code === v),
    diagnostic('CONFIG_LANGUAGE', 'Choose a supported language (' + LANGUAGES.join(', ') + ').', {
      key: 'language',
      languages: LANGUAGES.join(', '),
    }),
  ],
  theme: [nonBlank, diagnostic('CONFIG_THEME', 'The theme ID must be a nonempty string.', { key: 'theme' })],
  workflowOrder: [
    (ids) => Array.isArray(ids) && ids.every(nonBlank) && new Set(ids).size === ids.length,
    diagnostic('CONFIG_WORKFLOW_ORDER', 'The workflow order must contain unique workflow IDs.', {
      key: 'workflowOrder',
    }),
  ],
  workflowGroups: [
    validGroups,
    diagnostic(
      'CONFIG_GROUPS',
      'Each group needs a name and a workflow list. Group names and workflow IDs must be unique.',
      { key: 'workflowGroups' },
    ),
  ],
  a2ui: [
    (v) => typeof v === 'boolean',
    diagnostic('CONFIG_A2UI', 'The A2UI setting must be true or false.', { key: 'a2ui' }),
  ],
  maxConcurrentAgents: [
    (v) => integer(v) && v >= 1,
    diagnostic('CONFIG_CONCURRENCY', 'The concurrent agent limit must be a positive integer.', {
      key: 'maxConcurrentAgents',
    }),
  ],
};

// On boot, only invalid items are recovered with default values; API requests are rejected entirely.
function pick(source: Partial<AppConfig>, strict: boolean): Partial<AppConfig> {
  const picked: Record<string, unknown> = {};
  for (const key of Object.keys(rules) as (keyof AppConfig)[]) {
    const value = source[key];
    if (value === undefined) continue;
    const [valid, error] = rules[key];
    if (valid(value)) picked[key] = structuredClone(value);
    else if (strict) throw new CoreError('INVALID', error);
  }
  return picked;
}

export async function createConfigStore(file: string): Promise<ConfigStore & { markets: MarketStore }> {
  const queue = new SerialQueue();
  let current = structuredClone(DEFAULT_CONFIG);
  let markets: readonly MarketSource[] = [];
  try {
    const saved = JSON.parse(await readFile(file, 'utf8'));
    Object.assign(current, pick(saved, false));
    markets = customMarkets(saved.pluginMarkets);
  } catch {
    // Starts with default values on first run or when a file is corrupted.
  }
  // Market changes require repository validation. The general settings API cannot write this field.
  async function persist(next: AppConfig, custom: readonly MarketSource[]) {
    await writeFileAtomic(file, jsonFile(custom.length ? { ...next, pluginMarkets: custom } : next));
    current = next;
    markets = custom;
  }
  return {
    markets: {
      get: () => structuredClone(markets),
      save: (items) => queue.run('config', () => persist(current, structuredClone(items))),
    },
    get: () => structuredClone(current),
    async update(patch) {
      const changes = pick(patch, true);
      return queue.run('config', async () => {
        await persist({ ...current, ...changes }, markets);
        return structuredClone(current);
      });
    },
    forgetWorkflow(id) {
      return queue.run('config', async () => {
        const { workflowGroups, workflowOrder } = current;
        if (!workflowOrder.includes(id) && !workflowGroups.some((group) => group.workflows.includes(id))) return;
        const next = structuredClone(current);
        next.workflowOrder = next.workflowOrder.filter((item) => item !== id);
        for (const group of next.workflowGroups) group.workflows = group.workflows.filter((item) => item !== id);
        await persist(next, markets);
        return structuredClone(current);
      });
    },
  };
}
