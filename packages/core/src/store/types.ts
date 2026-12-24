import type {
  EventStamp,
  TaskRecord,
  TaskPlan,
  StoredFile,
  Upload,
  WorkspaceFile,
  ChatRecord,
  RunRecord,
  TaskEventInput,
  ChatEventInput,
  TaskLast,
  StoredList,
  StoredCron,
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
  saveAttachments(id: string, uploads: readonly Upload[]): Promise<StoredFile[]>;
  removeAttachments(id: string, files: readonly StoredFile[]): Promise<void>;
  /** `path` is relative to the workspace. */
  openFile(id: string, path: string): Promise<WorkspaceFile>;
  flush(): Promise<void>;
}

export interface OutputStage {
  /** Copy a file from any readable location. Relative paths resolve from the workspace. */
  add(source: string): Promise<StoredFile>;
  /** Publish the copies, replacing an earlier declaration of the same run. */
  commit(): Promise<void>;
  discard(): Promise<void>;
}

export interface TaskStore extends JournalStore<TaskRecord, TaskEventInput> {
  create(record: TaskRecord, plan?: TaskPlan, uploads?: readonly Upload[]): Promise<void>;
  plan(id: string): TaskPlan | undefined;
  /** `folder` identifies the run and round that returned the files. */
  stageOutput(id: string, folder: string): Promise<OutputStage>;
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

export interface CronStore {
  get(workflow: string, trigger: string): Promise<StoredCron>;
  set(workflow: string, trigger: string, state: StoredCron): Promise<void>;
  remove(workflow: string, trigger: string): Promise<void>;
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
