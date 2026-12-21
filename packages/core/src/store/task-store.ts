import {
  assertFolderName,
  entryNames,
  prepareWorkflowShared,
  writeFileAtomic,
  jsonFile,
  readOptional,
} from '../files.js';
import { join } from 'node:path';
import { realpath, rm } from 'node:fs/promises';
import { Journal } from './journal.js';
import { appendJsonl, readJsonl, type JsonlTail } from './jsonl.js';
import { saveOutputFile, openOutputFile } from './output-files.js';
import type { TaskPlan, ResultFile, RunRecord, TaskEventInput, TaskLast, TaskRecord } from '../records.js';
import type { TaskStore } from './types.js';

interface TaskStoreOptions {
  workflowsDir: string;
  parseDefinition(value: unknown): { definition: TaskPlan | null };
  now?: () => Date;
}
type Runs = JsonlTail & { records: RunRecord[]; plan?: TaskPlan };

class Tasks extends Journal<TaskRecord, TaskEventInput, Runs> implements TaskStore {
  constructor(
    private root: string,
    private readonly parseDefinition: TaskStoreOptions['parseDefinition'],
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
  protected override async readData(dir: string): Promise<Runs> {
    const runs = await readJsonl<RunRecord>(join(dir, 'runs.jsonl'));
    const plan = await readOptional(join(dir, 'plan.json'));
    if (plan) {
      try {
        const { definition } = this.parseDefinition(JSON.parse(plan));
        if (definition) return { ...runs, plan: definition };
      } catch {
        // Keep history accessible, but never continue an unreadable plan against a different workflow.
      }
    }
    return runs;
  }

  override create(task: TaskRecord, plan?: TaskPlan) {
    const snapshot = structuredClone(plan);
    return this.createEntry(task, async (dir) => {
      if (snapshot) await writeFileAtomic(join(dir, 'plan.json'), jsonFile(snapshot));
      return { records: [], torn: false, plan: snapshot };
    });
  }

  plan(id: string) {
    return structuredClone(this.require(id).data?.plan);
  }

  resultFile(id: string, run: string, fileID: string) {
    const records = this.entries.get(id)?.data?.records;
    return structuredClone(
      records
        ?.findLast((item) => item.run === run && item.status === 'done')
        ?.files?.find((file) => file.id === fileID),
    );
  }

  saveFile(id: string, path: string) {
    return saveOutputFile(this.require(id).dir, path);
  }

  openFile(id: string, file: ResultFile, range?: { start: number; end: number }) {
    return openOutputFile(this.require(id).dir, file, range);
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
  async removeTask(id: string) {
    const entry = this.require(id);
    await this.writes.run(id, async () => {
      // Only delete the indexed task directory. A linked workflow or tasks folder could point outside the store.
      const root = await realpath(this.root);
      if ((await realpath(entry.dir)) !== join(root, entry.record.workflow, 'tasks', id)) {
        throw new Error('Cannot delete a linked task directory.');
      }
      await rm(entry.dir, { recursive: true, force: true });
      this.entries.delete(id);
    });
  }
  async removeWorkflow(workflow: string) {
    const ids = Array.from(this.entries.values())
      .filter((e) => e.record.workflow === workflow)
      .map((e) => e.record.id);
    return this.discard(ids, this.tasksDir(workflow));
  }
}

export function createTaskStore({ workflowsDir, parseDefinition, now }: TaskStoreOptions) {
  return new Tasks(workflowsDir, parseDefinition, now);
}
