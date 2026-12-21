/** Small mockups for workflow engine testing */
import type { A2uiProcessor } from '../a2ui/types.js';
import type { IdKind } from '../engine/ids.js';
import type {
  Found,
  LoadedPlugin,
  PluginNls,
  PluginStore,
  IconPart,
  PluginNodeDef,
  PluginRepo,
  PluginSourceDef,
  ProfileTypeDef,
} from '../plugins/types.js';
import { splitUse, type WorkflowDefinition } from '@yes-chef/workflow';
import type { TextPart } from '../records.js';
import type {
  CreateCronScheduler,
  CronEntry,
  CronScheduler,
} from '../triggers/types.js';
import type { JsonValue } from '../json.js';
import type { StoredWorkflow, WorkflowRepo } from '../workflow/types.js';

/** Shows a scheduled interval and a scheduler that can pull it during testing */
export class FakeCron {
  entries: CronEntry[] = [];
  stops = 0;
  #onFire: ((key: string) => void) | null = null;

  readonly create: CreateCronScheduler = (onFire) => {
    this.#onFire = onFire;
    const scheduler: CronScheduler = {
      sync: (entries) => {
        this.entries = entries.map((entry) => ({ ...entry }));
      },
      stop: () => {
        this.stops += 1;
        this.entries = [];
      },
    };
    return scheduler;
  };

  fire(key: string): void {
    if (!this.#onFire) throw new Error('Scheduler not created.');
    this.#onFire(key);
  }
}

/** One fake plugin. Most bundles are empty. */
export interface FakePlugin {
  id: string;
  builtin?: boolean;
  name?: string;
  description?: string;
  version?: string;
  /** Translations pulled from `package.nls*.json` */
  nls?: PluginNls;
  /** Absolute path to the plugin icon */
  icon?: string;
  /** Reason for unreadability. If present, clears the node, data source, and plugin profile type */
  error?: string;
  profiles?: Record<string, ProfileTypeDef>;
  nodes?: Record<string, PluginNodeDef>;
  sources?: Record<string, PluginSourceDef>;
  /** Absolute paths to separate icons for nodes and data sources. Keys are `node:name`, `source:name` */
  partIcons?: Record<string, string>;
}

interface FakeEntry {
  plugin: LoadedPlugin;
  icons: Map<string, string>;
}

function loaded(fake: FakePlugin): FakeEntry {
  const broken = fake.error !== undefined;
  const plugin: LoadedPlugin = {
    id: fake.id,
    builtin: fake.builtin ?? false,
    name: fake.name ?? fake.id,
    ...(fake.description !== undefined && { description: fake.description }),
    ...(fake.version !== undefined && { version: fake.version }),
    ...(fake.nls !== undefined && { nls: fake.nls }),
    ...(broken && { error: fake.error }),
    profiles: broken ? {} : { ...fake.profiles },
    nodes: broken ? {} : { ...fake.nodes },
    sources: broken ? {} : { ...fake.sources },
  };
  const icons = new Map(Object.entries(fake.partIcons ?? {}));
  if (fake.icon) icons.set('', fake.icon);
  return { plugin, icons };
}

/**
 * Instead of a folder, a repository that holds the plugin definition passed in. The test passes the `execute` and
 * `items` as functions. It caches the definition upon creation, and any updated definition via `replace` is
 * reflected in the next `load`. The lookup rules (does not search for unread plugins, uses the plugin's icon
 * instead) match the actual repository behavior.
 */
export class FakePluginRepo implements PluginRepo {
  /** The number of times `load` has been called. */
  loads = 0;
  #next: FakePlugin[];
  #entries = new Map<string, FakeEntry>();

  constructor(plugins: FakePlugin[] = []) {
    this.#next = plugins;
    this.#apply();
  }

  /** Determines which plugin to load in the next `load`. */
  replace(plugins: FakePlugin[]): void {
    this.#next = plugins;
  }

  #apply(): void {
    const entries = this.#next.map(loaded);
    entries.sort((a, b) =>
      a.plugin.builtin !== b.plugin.builtin
        ? a.plugin.builtin
          ? -1
          : 1
        : a.plugin.id < b.plugin.id
          ? -1
          : 1,
    );
    this.#entries = new Map(entries.map((entry) => [entry.plugin.id, entry]));
  }

  #find<T>(
    use: string,
    defsOf: (plugin: LoadedPlugin) => Record<string, T>,
  ): Found<T> | null {
    const parsed = splitUse(use);
    const plugin = parsed && this.#entries.get(parsed.plugin)?.plugin;
    if (!parsed || !plugin || plugin.error !== undefined) return null;
    const defs = defsOf(plugin);
    if (!Object.hasOwn(defs, parsed.name)) return null;
    return { plugin, name: parsed.name, def: defs[parsed.name]! };
  }

  load(): Promise<void> {
    this.loads += 1;
    this.#apply();
    return Promise.resolve();
  }

  list(): LoadedPlugin[] {
    return [...this.#entries.values()].map(({ plugin }) => plugin);
  }

  get(id: string): LoadedPlugin | null {
    return this.#entries.get(id)?.plugin ?? null;
  }

  node(use: string): Found<PluginNodeDef> | null {
    return this.#find(use, (plugin) => plugin.nodes);
  }

  source(use: string): Found<PluginSourceDef> | null {
    return this.#find(use, (plugin) => plugin.sources);
  }

  hasIcon(id: string, part?: IconPart) {
    const file = this.iconFile(id, part);
    return file !== null && (!part || file !== this.iconFile(id));
  }
  async readIcon(id: string, part?: IconPart) {
    const icon = this.iconFile(id, part);
    if (!icon) return null;
    const type = icon.endsWith('.png')
      ? ('image/png' as const)
      : ('image/svg+xml' as const);
    return { type, bytes: new TextEncoder().encode(icon) };
  }

  private iconFile(
    id: string,
    part?: { kind: 'node' | 'source'; name: string },
  ): string | null {
    const entry = this.#entries.get(id);
    if (!entry) return null;
    const fallback = entry.icons.get('') ?? null;
    if (!part) return fallback;
    const defs =
      part.kind === 'node' ? entry.plugin.nodes : entry.plugin.sources;
    if (!Object.hasOwn(defs, part.name)) return null;
    return entry.icons.get(`${part.kind}:${part.name}`) ?? fallback;
  }
}

/** The plugin profile type used by `test/send`. The token is secret. */
export const BOT_PROFILE: ProfileTypeDef = {
  name: 'Bot',
  schema: {
    type: 'object',
    properties: {
      token: { type: 'string', format: 'password' },
      server: { type: 'string' },
    },
    required: ['token'],
  },
};

/**
 * Default `test` plugin. Match the names and schemas in `TEST_PLUGIN_NODES` and `TEST_PLUGIN_SOURCES` in
 * `workflows.ts`. The echo node returns its text input, send uses a bot profile without producing a result,
 * notify calls `ctx.notify`, and the issues source returns an empty list.
 */
function testDefaults(): Pick<
  Required<FakePlugin>,
  'profiles' | 'nodes' | 'sources'
> {
  return {
    profiles: { bot: BOT_PROFILE },
    nodes: {
      echo: {
        name: 'Undo',
        input: { type: 'object', properties: { text: { type: 'string' } } },
        output: { type: 'object', properties: { text: { type: 'string' } } },
        execute: ({ input }) => ({ text: input['text'] ?? '' }),
      },
      send: {
        name: 'Send',
        profile: 'bot',
        input: {
          type: 'object',
          properties: {
            message: { type: 'string' },
            target: { type: 'string' },
          },
          required: ['message'],
        },
        execute: () => undefined,
      },
      notify: {
        name: 'Notify',
        input: {
          type: 'object',
          properties: { title: { type: 'string' }, body: { type: 'string' } },
          required: ['title'],
        },
        async execute({ input }, ctx) {
          await ctx.notify({
            title: input['title'] as string,
            ...(input['body'] !== undefined && {
              body: input['body'] as string,
            }),
          });
        },
      },
    },
    sources: {
      issues: {
        name: 'Issue',
        params: {
          type: 'object',
          properties: { project: { type: 'string' } },
        },
        output: {
          type: 'object',
          properties: { key: { type: 'string' }, url: { type: 'string' } },
        },
        items: () => [],
      },
    },
  };
}

export interface TestPluginPatch extends Omit<
  Partial<FakePlugin>,
  'nodes' | 'sources'
> {
  /** Overwrites the base node with the same name. If the name does not exist, it creates a new node. */
  nodes?: Record<string, Partial<PluginNodeDef>>;
  sources?: Record<string, Partial<PluginSourceDef>>;
}

function merge<T extends { name: string }>(
  defaults: Record<string, T>,
  patch: Record<string, Partial<T>> | undefined,
  fallback: (name: string) => T,
): Record<string, T> {
  const merged = { ...defaults };
  for (const [name, change] of Object.entries(patch ?? {})) {
    merged[name] = { ...(defaults[name] ?? fallback(name)), ...change };
  }
  return merged;
}

/** Test plugin `test`. Updates part of a node or data source. */
export function testPlugin(patch: TestPluginPatch = {}): FakePlugin {
  const defaults = testDefaults();
  return {
    ...patch,
    id: patch.id ?? 'test',
    profiles: { ...defaults.profiles, ...patch.profiles },
    nodes: merge(defaults.nodes, patch.nodes, (name) => ({
      name,
      execute: () => undefined,
    })),
    sources: merge(defaults.sources, patch.sources, (name) => ({
      name,
      items: () => [],
    })),
  };
}

/** A memory-based store for definitions. Returns a copy each time it is read. */
export class MemoryWorkflowRepo implements WorkflowRepo {
  readonly #stored = new Map<string, StoredWorkflow>();

  constructor(definitions: Record<string, WorkflowDefinition> = {}) {
    for (const [id, definition] of Object.entries(definitions)) {
      this.put(id, definition);
    }
  }

  put(id: string, definition: WorkflowDefinition): void {
    this.#stored.set(id, { id, definition: structuredClone(definition) });
  }

  /** Simulates a broken file. */
  breakFile(id: string, error = 'Invalid JSON in workflow.json.'): void {
    this.#stored.set(id, {
      id,
      definition: null,
      error,
      file: `/data/workflows/${id}/workflow.json`,
    });
  }

  /** Used when modifying definitions during testing. */
  edit(id: string, change: (definition: WorkflowDefinition) => void): void {
    const definition = this.#stored.get(id)?.definition;
    if (!definition) throw new Error(`Cannot read workflow ${id}.`);
    change(definition);
  }

  list(): Promise<StoredWorkflow[]> {
    return Promise.resolve(
      [...this.#stored.values()]
        .sort((a, b) => (a.id < b.id ? -1 : 1))
        .map((stored) => structuredClone(stored)),
    );
  }

  get(id: string): Promise<StoredWorkflow | null> {
    const stored = this.#stored.get(id);
    return Promise.resolve(stored ? structuredClone(stored) : null);
  }

  save(id: string, definition: WorkflowDefinition): Promise<void> {
    this.put(id, definition);
    return Promise.resolve();
  }

  remove(id: string): Promise<void> {
    this.#stored.delete(id);
    return Promise.resolve();
  }
}

export const A2UI_SNIPPET = '<<A2UI instructions>>';

/**
 * Mock A2UI parser. `A2UI:` marks a surface, `BROKEN:` supplies an error reason and other content stays plain text.
 */
export function stubA2ui(): A2uiProcessor {
  return {
    promptSnippet: A2UI_SNIPPET,
    parse(text): TextPart[] {
      if (text.startsWith('A2UI:')) {
        return [
          { type: 'a2ui', surfaceId: 's1', messages: [], hasAction: false },
        ];
      }
      if (text.startsWith('BROKEN:')) {
        return [
          {
            type: 'a2ui-error',
            raw: text,
            error: text.slice('BROKEN:'.length),
          },
        ];
      }
      return [{ type: 'text', text }];
    },
  };
}

/** A clock that schedules tests. */
export interface TestClock {
  now(): Date;
  advance(ms: number): void;
}

export function fixedClock(start = '2026-12-11T00:00:00.000Z'): TestClock {
  let time = Date.parse(start);
  return {
    now: () => new Date(time),
    advance(ms) {
      time += ms;
    },
  };
}

/**
 * An ID that increments sequentially, e.g., `task_1`, `run_1`, `workflow_1`. Uses the same prefix as actual IDs
 * (`engine/ids.ts`).
 */
export function sequentialIds(): (kind: IdKind) => string {
  const counts: Record<IdKind, number> = {
    task: 0,
    run: 0,
    workflow: 0,
    profile: 0,
    chat: 0,
    file: 0,
  };
  return (kind) => {
    counts[kind] += 1;
    return `${kind}_${counts[kind]}`;
  };
}

/**
 * A plugin store that exists only in memory (`ctx.store`). Used by tests that directly invoke plugins. Values are
 * passed by copy.
 */
export function memoryStore(): PluginStore {
  const values = new Map<string, JsonValue>();
  return {
    get: (key) =>
      Promise.resolve(
        values.has(key) ? structuredClone(values.get(key)) : undefined,
      ),
    set(key, value) {
      values.set(key, structuredClone(value));
      return Promise.resolve();
    },
    delete(key) {
      values.delete(key);
      return Promise.resolve();
    },
  };
}
