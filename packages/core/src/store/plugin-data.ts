import { writeFileAtomic, assertFolderName, readOptional, archiveBroken, jsonFile } from '../files.js';
import { join } from 'node:path';
import { isObject, parseJson, type JsonObject, type JsonValue } from '../json.js';
import type { PluginStore } from '../plugins/contract.js';
import type { PluginDataStore } from './types.js';

export interface PluginDataStoreOptions {
  dir: string;
  now?: () => Date;
  write?: (file: string, text: string) => Promise<void>;
  log?: (message: string, error?: unknown) => void;
}

function checkKey(key: string) {
  if (typeof key !== 'string' || !key)
    throw new TypeError(`Plugin storage keys must be nonempty strings: ${String(key)}`);
}

// Rejects silently serialized values (Date, NaN, empty arrays, etc.) along with their paths.
function jsonCopy(value: unknown, path = 'value', parents = new Set<object>()): JsonValue {
  const invalid = (kind: string) => new TypeError(`Plugin storage accepts only JSON values. Found ${kind} at ${path}.`);
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return value;
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw invalid(String(value));
    return value;
  }
  if (typeof value !== 'object') throw invalid(typeof value);
  if (parents.has(value)) throw invalid('a circular reference');
  parents.add(value);
  try {
    if (Array.isArray(value)) return Array.from(value, (v, i) => jsonCopy(v, `${path}[${i}]`, parents));
    const proto = Object.getPrototypeOf(value);
    if (proto !== Object.prototype && proto !== null) throw invalid(value.constructor?.name ?? 'an object');
    return Object.fromEntries(
      Object.entries(value)
        .filter(([, v]) => v !== undefined)
        .map(([k, v]) => [k, jsonCopy(v, `${path}.${k}`, parents)]),
    );
  } finally {
    parents.delete(value);
  }
}

type Values = Map<string, JsonValue>;

function openStore(
  id: string,
  { dir, now = () => new Date(), log = console.warn, write = writeFileAtomic }: PluginDataStoreOptions,
) {
  const file = join(dir, id, 'store.json');
  let loading: Promise<Values> | undefined;
  let writing: Promise<void> | undefined;
  let dirty = false;

  async function read(): Promise<Values> {
    const text = await readOptional(file);
    if (text === undefined) return new Map();
    const parsed = parseJson(text);
    const data = 'value' in parsed ? parsed.value : null;
    if (isObject(data) && data.version === 1 && isObject(data.values))
      return new Map(Object.entries(data.values as JsonObject));
    try {
      const broken = await archiveBroken(file, now());
      log(`Could not read the storage file for plugin ${id}. Moved it to ${broken} and started with empty storage.`);
    } catch (error) {
      log(`Could not back up storage for plugin ${id}. The next write will replace ${file}.`, error);
    }
    return new Map();
  }

  function load(key: string) {
    checkKey(key);
    return (loading ??= read().catch((error) => {
      loading = undefined;
      throw error;
    }));
  }

  // Applies changes in a single write operation. Any changes occurring during write are deferred to the next
  // write.
  function drain(values: Values) {
    return (writing ??= Promise.resolve().then(async () => {
      try {
        while (dirty) {
          dirty = false;
          await write(file, jsonFile({ version: 1, values: Object.fromEntries(values) }));
        }
      } catch (error) {
        dirty = true;
        log(`Could not write the storage file for plugin ${id}.`, error);
      } finally {
        writing = undefined;
      }
    }));
  }

  const store: PluginStore = {
    async get(key) {
      return structuredClone((await load(key)).get(key));
    },
    async set(key, value) {
      checkKey(key);
      const copy = jsonCopy(value);
      const values = await load(key);
      values.set(key, copy);
      dirty = true;
      void drain(values);
    },
    async delete(key) {
      const values = await load(key);
      if (!values.delete(key)) return;
      dirty = true;
      void drain(values);
    },
  };

  return {
    store,
    async flush() {
      // After loading, operations (set/delete) in registration order are reflected before any write operations
      // proceed.
      const values = await loading?.catch(() => undefined);
      await writing;
      if (dirty && values) await drain(values);
    },
  };
}

export function createPluginDataStore(options: PluginDataStoreOptions): PluginDataStore {
  const stores = new Map<string, ReturnType<typeof openStore>>();
  return {
    of(id) {
      assertFolderName('plugin ID', id);
      if (!stores.has(id)) stores.set(id, openStore(id, options));
      return stores.get(id)!.store;
    },
    async flush() {
      await Promise.all(Array.from(stores.values(), (s) => s.flush()));
    },
  };
}
