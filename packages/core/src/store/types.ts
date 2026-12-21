import type {
  EventStamp,
  TaskRecord,
  TaskPlan,
  ResultFile,
  StoredFile,
  ChatRecord,
  RunRecord,
  TaskEventInput,
  ChatEventInput,
  TaskLast,
  StoredList,
} from '../records.js';
import type { PluginStore } from '../plugins/contract.js';
export interface JournalStore<R, Input> {
  load(): Promise<void>;
  list(): R[];
  get(id: string): R | undefined;
  create(record: R): Promise<void>;
  save(record: R): Promise<void>;
  appendEvent(id: string, event: Input): Promise<Input & EventStamp>;
  events(id: string, afterSeq?: number): Promise<(Input & EventStamp)[]>;
  workspaceDir(id: string): string;
  flush(): Promise<void>;
}

export interface TaskStore extends JournalStore<TaskRecord, TaskEventInput> {
  create(record: TaskRecord, plan?: TaskPlan): Promise<void>;
  plan(id: string): TaskPlan | undefined;
  resultFile(id: string, run: string, fileID: string): ResultFile | undefined;
  saveFile(id: string, path: string): Promise<StoredFile>;
  openFile(id: string, file: ResultFile, range?: { start: number; end: number }): Promise<ReadableStream<Uint8Array>>;
  prepareShared(workflow: string): Promise<string>;
  runs(id: string): RunRecord[];
  appendRun(id: string, run: RunRecord): Promise<void>;
  /** Update the summary only in memory and save it together in the next save operation. */
  setLast(id: string, last: TaskLast): void;
  removeTask(id: string): Promise<void>;
  removeWorkflow(workflow: string): Promise<void>;
}

export interface ChatStore extends JournalStore<ChatRecord, ChatEventInput> {
  remove(id: string): Promise<void>;
}

export interface ListStore {
  get(workflow: string, trigger: string): Promise<StoredList | null>;
  set(workflow: string, trigger: string, list: StoredList): Promise<void>;
  workspaceDir(workflow: string, trigger: string): string;
  prepareWorkspace(workflow: string, trigger: string): Promise<string>;
  removeWorkflow(workflow: string): Promise<void>;
}

export interface PluginDataStore {
  of(pluginId: string): PluginStore;
  flush(): Promise<void>;
}
