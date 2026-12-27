import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import type { StreamEvent } from '../api-types.js';
import { createConfigStore } from '../config/config-store.js';
import { dataPaths, type DataPaths } from '../config/paths.js';
import type { AppConfig, ConfigStore } from '../config/types.js';
import { createEngine } from '../engine/engine.js';
import type { IdKind } from '../engine/ids.js';
import type { Engine, EngineDeps } from '../engine/ports.js';
import type { Notification } from '../nodes/types.js';
import { plainSecretBox } from '../profiles/secret-box.js';
import { createProfileStore } from '../profiles/store.js';
import type { ProfileStore } from '../profiles/types.js';
import { createChatStore } from '../store/chat-store.js';
import { createListStore } from '../store/list-store.js';
import { createCronStore } from '../store/cron-store.js';
import { createPluginDataStore } from '../store/plugin-data.js';
import { parseStoredDefinition } from '../workflow/schema.js';
import { createTaskStore } from '../store/task-store.js';
import type {
  ChatEvent,
  ChatRecord,
  TaskEvent,
  TaskRecord,
} from '../records.js';
import type { ChatStore, TaskStore } from '../store/types.js';
import type { WorkflowDefinition } from '@yes-chef/workflow';
import type { ValidateWorkflow } from '../workflow/types.js';
import { FakeAdapter } from './fake-adapter.js';
import {
  FakeCron,
  FakePluginRepo,
  fixedClock,
  MemoryWorkflowRepo,
  sequentialIds,
  testPlugin,
  type FakePlugin,
  type TestClock,
} from './fakes.js';

export interface TestEngineOptions {
  /** Writes to this data folder. Skips on restart simulation. Creates a temporary folder if it doesn't exist. */
  home?: string;
  workflows?: MemoryWorkflowRepo | Record<string, WorkflowDefinition>;
  config?: Partial<AppConfig>;
  /** Creates one `claude` adapter if not present. */
  adapters?: FakeAdapter[];
  /** Creates one test plugin `test` if not present (`testPlugin()`). */
  plugins?: FakePluginRepo | FakePlugin[];
  /** Returns the received definition unchanged if not present. */
  validate?: ValidateWorkflow;
  checkCron?: (expression: string) => string | null;
  ids?: (kind: IdKind) => string;
  clock?: TestClock;
  /** Does not call `start()` if false. */
  start?: boolean;
}

export interface TestEngine {
  engine: Engine;
  deps: EngineDeps;
  home: string;
  paths: DataPaths;
  /** The first adapter. */
  adapter: FakeAdapter;
  adapters: FakeAdapter[];
  workflows: MemoryWorkflowRepo;
  plugins: FakePluginRepo;
  /**
   * Actual plaintext secret storage at `data_folder/plugins/{plugin_id}/profiles/`, with IDs like `profile_1`,
   * `profile_2`.
   */
  profiles: ProfileStore;
  cron: FakeCron;
  tasks: TaskStore;
  /** Actual assistant conversation storage at `data_folder/chats/`. */
  chats: ChatStore;
  config: ConfigStore;
  clock: TestClock;
  ids: (kind: IdKind) => string;
  /** Subscribes to received events. */
  stream: StreamEvent[];
  /** Sent via OS notification. */
  osNotices: Notification[];
  logs: { message: string; error?: unknown }[];
  /** Remaining records in `events.jsonl` */
  events(taskId: string): Promise<TaskEvent[]>;
  task(id: string): TaskRecord;
  /** Remaining records in the `events.jsonl` of assistant conversation */
  chatEvents(chatId: string): Promise<ChatEvent[]>;
  chat(id: string): ChatRecord;
  /**
   * Workflow folder (`{data folder}/workflows/{workflow ID}/tasks/{task ID}`). The task must exist in the
   * repository.
   */
  taskDir(id: string): string;
  /**
   * Shut down this workflow engine and start a new workflow engine with the same data folder, same workflow, and
   * same plugin.
   */
  restart(options?: Omit<TestEngineOptions, 'home'>): Promise<TestEngine>;
  /** Shut down and clear the temporary folder. */
  cleanup(): Promise<void>;
}

const acceptAll: ValidateWorkflow = (input) => ({
  definition: input as WorkflowDefinition,
  errors: [],
  warnings: [],
});

/** To avoid overlap, resume from the saved plugin profile count. */
function profileIds(start: number): () => string {
  let count = start;
  return () => `profile_${++count}`;
}

/**
 * Create the workflow engine with the actual file repository (temporary folder) and a fake adapter, plugin, and
 * scheduler.
 */
export async function createTestEngine(
  options: TestEngineOptions = {},
): Promise<TestEngine> {
  const home =
    options.home ?? (await mkdtemp(join(tmpdir(), 'yes-chef-engine-')));
  const paths = dataPaths(home);
  const clock = options.clock ?? fixedClock();
  const ids = options.ids ?? sequentialIds();
  const workflows =
    options.workflows instanceof MemoryWorkflowRepo
      ? options.workflows
      : new MemoryWorkflowRepo(options.workflows);
  const plugins =
    options.plugins instanceof FakePluginRepo
      ? options.plugins
      : new FakePluginRepo(options.plugins ?? [testPlugin()]);
  const adapters = options.adapters ?? [new FakeAdapter()];
  const tasks = createTaskStore({
    parseDefinition: parseStoredDefinition,
    workflowsDir: paths.workflows,
    now: clock.now,
  });
  const chats = createChatStore({ dir: paths.chats, now: clock.now });
  const config = await createConfigStore(paths.config);
  if (options.config) await config.update(options.config);
  let nextProfileId = () => 'profile_0';
  const profiles = createProfileStore({
    dir: paths.plugins,
    box: plainSecretBox(),
    now: clock.now,
    newId: () => nextProfileId(),
    log: () => undefined,
  });
  await profiles.load();
  nextProfileId = profileIds(profiles.list().length);
  const cron = new FakeCron();
  const osNotices: Notification[] = [];
  const logs: TestEngine['logs'] = [];

  const unavailable = (): never => {
    throw new Error('Engine test invoked a system operation.');
  };
  const deps: EngineDeps = {
    system: {
      version: 'test',
      update: unavailable,
      cliLink: unavailable,
      linkCli: unavailable,
    },
    config,
    workflows,
    plugins,
    profiles,
    pluginDir: paths.plugins,
    tasks,
    chats,
    lists: createListStore(paths.workflows),
    cronStore: createCronStore(paths.workflows),
    pluginData: createPluginDataStore({
      dir: paths.plugins,
      now: clock.now,
      log: (message, error) => logs.push({ message, error }),
    }),
    adapters,
    osNotify: (notification) => osNotices.push(notification),
    cliBinDir: paths.bin,
    apiUrl: () => 'http://127.0.0.1:4720',
    now: clock.now,
    newId: ids,
    validate: options.validate ?? acceptAll,
    checkCron:
      options.checkCron ??
      ((expression) =>
        expression === 'bad' ? 'Invalid cron expression' : null),
    createCron: cron.create,
    log: (message, error) => logs.push({ message, error }),
  };
  const engine = createEngine(deps);
  const stream: StreamEvent[] = [];
  engine.subscribe((event) => stream.push(event));
  if (options.start !== false) await engine.start();

  const testEngine: TestEngine = {
    engine,
    deps,
    home,
    paths,
    adapter: adapters[0]!,
    adapters,
    workflows,
    plugins,
    profiles,
    cron,
    tasks,
    chats,
    config,
    clock,
    ids,
    stream,
    osNotices,
    logs,
    events: (taskId) => tasks.events(taskId),
    task(id) {
      const task = tasks.get(id);
      if (!task) throw new Error(`Task not found: ${id}`);
      return task;
    },
    chatEvents: (chatId) => chats.events(chatId),
    chat(id) {
      const chat = chats.get(id);
      if (!chat) throw new Error(`Assistant conversation not found: ${id}`);
      return chat;
    },
    taskDir: (id) => dirname(tasks.workspaceDir(id)),
    async restart(restartOptions = {}) {
      await engine.stop();
      return createTestEngine({
        workflows,
        plugins,
        clock,
        ids,
        validate: options.validate,
        checkCron: options.checkCron,
        adapters: adapters.map(
          (adapter) =>
            new FakeAdapter({
              id: adapter.id,
              name: adapter.name,
              supports: adapter.supports,
            }),
        ),
        ...restartOptions,
        home,
      });
    },
    async cleanup() {
      await engine.stop();
      await rm(home, { recursive: true, force: true });
    },
  };
  return testEngine;
}

/** Retrieve records one type at a time in sequence. */
export function kinds(events: readonly (TaskEvent | ChatEvent)[]): string[] {
  return events.map((event) => event.kind);
}

/** Promise to determine when the test ends */
export function deferred<T>(): {
  promise: Promise<T>;
  resolve(value: T): void;
  reject(error: unknown): void;
} {
  return Promise.withResolvers<T>();
}
