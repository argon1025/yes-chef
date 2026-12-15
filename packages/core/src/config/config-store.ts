import { buildConfig } from '../build-config.generated.js';
import { DEFAULT_LANGUAGE, LANGUAGES } from '../languages.js';
import { jsonFile, writeFileAtomic } from '../files.js';
import { readFile } from 'node:fs/promises';
import { isObject } from '../json.js';
import { SerialQueue } from '../serial.js';
import { ConfigError, type AppConfig, type ConfigStore } from './types.js';

export const DEFAULT_CONFIG: AppConfig = {
  port: buildConfig.apiPort,
  language: DEFAULT_LANGUAGE,
  theme: 'dark',
  workflowGroups: [],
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
    const { name, workflows: ids } = group;
    if (!nonBlank(name) || name !== name.trim() || names.has(name) || !Array.isArray(ids)) return false;
    names.add(name);
    for (const id of ids) {
      if (!nonBlank(id) || workflows.has(id)) return false;
      workflows.add(id);
    }
  }
  return true;
}

type Rule = [validate: (value: unknown) => boolean, message: string];
const rules: Record<keyof AppConfig, Rule> = {
  port: [(v) => integer(v) && v >= 1024 && v <= 65535, 'The port must be an integer between 1024 and 65535.'],
  language: [(v) => LANGUAGES.some((code) => code === v), `Choose a supported language (${LANGUAGES.join(', ')}).`],
  theme: [nonBlank, 'The theme ID must be a nonempty string.'],
  workflowGroups: [
    validGroups,
    'Each group needs a name and a workflow list. Group names and workflow IDs must be unique.',
  ],
  a2ui: [(v) => typeof v === 'boolean', 'The A2UI setting must be true or false.'],
  maxConcurrentAgents: [(v) => integer(v) && v >= 1, 'The concurrent agent limit must be a positive integer.'],
};

// On boot, only invalid items are recovered with default values; API requests are rejected entirely.
function pick(source: Partial<AppConfig>, strict: boolean): Partial<AppConfig> {
  const picked: Record<string, unknown> = {};
  for (const key of Object.keys(rules) as (keyof AppConfig)[]) {
    const value = source[key];
    if (value === undefined) continue;
    const [valid, message] = rules[key];
    if (valid(value)) picked[key] = structuredClone(value);
    else if (strict) throw new ConfigError(key, message);
  }
  return picked;
}

export async function createConfigStore(file: string): Promise<ConfigStore> {
  const queue = new SerialQueue();
  let current = structuredClone(DEFAULT_CONFIG);
  try {
    Object.assign(current, pick(JSON.parse(await readFile(file, 'utf8')), false));
  } catch {
    // Starts with default values on first run or when a file is corrupted.
  }
  return {
    get: () => structuredClone(current),
    async update(patch) {
      const changes = pick(patch, true);
      return queue.run('config', async () => {
        const next = { ...current, ...changes };
        await writeFileAtomic(file, jsonFile(next));
        current = next;
        return structuredClone(next);
      });
    },
  };
}
