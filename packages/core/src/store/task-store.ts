import { assertFolderName, entryNames, prepareWorkflowShared } from '../files.js';
import { join } from 'node:path';
import { Journal } from './journal.js';
import { appendJsonl, readJsonl, type JsonlTail } from './jsonl.js';
import type { RunRecord, TaskEventInput, TaskLast, TaskRecord } from '../records.js';
import type { TaskStore } from './types.js';

interface TaskStoreOptions {
  workflowsDir: string;
  now?: () => Date;
}
type Runs = JsonlTail & { records: RunRecord[] };

class Tasks extends Journal<TaskRecord, TaskEventInput, Runs> implements TaskStore {
  constructor(
    private root: string,
    now?: () => Date,
  ) {
    super('Task', 'task.json', now);
  }

  private tasksDir(workflow: string) {
    assertFolderName('workflow ID', workflow);
    return join(this.root, workflow, 'tasks');
  }

  prepareShared(workflow: string) {
    return prepareWorkflowShared(this.root, workflow);
  }

  protected dirOf({ workflow, id }: TaskRecord) {
    return join(this.tasksDir(workflow), id);
  }
  protected async folders() {
    return (await entryNames(this.root)).map((owner) => ({ dir: this.tasksDir(owner), owner }));
  }
  protected readRecord(saved: Record<string, unknown>, id: string, workflow: string) {
    return { ...saved, id, workflow } as TaskRecord;
  }
  protected override readData(dir: string) {
    return readJsonl<RunRecord>(join(dir, 'runs.jsonl'));
  }

  override async save(task: TaskRecord) {
    // Even if the caller has a previous snapshot, the path and recent event summary are retained.
    const { workflow, last } = this.require(task.id).record;
    return super.save({ ...task, workflow, ...(last && { last }) });
  }
  setLast(id: string, last: TaskLast) {
    const entry = this.entries.get(id);
    if (!entry) return;
    entry.record.last = structuredClone(last);
    entry.dirty = true;
  }
  runs(id: string) {
    return structuredClone(this.entries.get(id)?.data?.records ?? []);
  }
  async appendRun(id: string, run: RunRecord) {
    const entry = this.require(id);
    const data = (entry.data ??= { records: [], torn: false });
    const copy = structuredClone(run);
    data.records.push(copy);
    return this.writes.run(id, () => appendJsonl(join(entry.dir, 'runs.jsonl'), data, copy));
  }
  async removeWorkflow(workflow: string) {
    const ids = Array.from(this.entries.values())
      .filter((e) => e.record.workflow === workflow)
      .map((e) => e.record.id);
    return this.discard(ids, this.tasksDir(workflow));
  }
}

export function createTaskStore({ workflowsDir, now }: TaskStoreOptions) {
  return new Tasks(workflowsDir, now);
}
