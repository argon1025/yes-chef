import {
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rm,
  stat,
  symlink,
  rename,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { workflow, agentNode } from '../test-support/workflows.js';
import { parseStoredDefinition } from '../workflow/schema.js';
import { createTaskStore } from './task-store.js';
import type { RunRecord, TaskEvent, TaskRecord } from '../records.js';

let home: string;
/** `{data folder}/workflows` */
let workflowsDir: string;

beforeEach(async () => {
  home = await mkdtemp(join(tmpdir(), 'yes-chef-tasks-'));
  workflowsDir = join(home, 'workflows');
});

afterEach(async () => {
  await rm(home, { recursive: true, force: true });
});

function open(now?: () => Date) {
  return createTaskStore({
    parseDefinition: parseStoredDefinition,
    workflowsDir,
    now,
  });
}

/** Reads from a new repository as if the app were restarted. */
async function reopen() {
  const store = open();
  await store.load();
  return store;
}

function task(id: string, patch: Partial<TaskRecord> = {}): TaskRecord {
  return {
    id,
    workflow: 'review',
    title: `Task ${id}`,
    trigger: { id: 't1', on: 'manual' },
    input: { pr: 'https://pr/1' },
    status: 'running',
    current: null,
    createdAt: '2026-12-11T00:00:00.000Z',
    updatedAt: '2026-12-11T00:00:00.000Z',
    ...patch,
  };
}

function run(id: string, patch: Partial<RunRecord> = {}): RunRecord {
  return {
    run: id,
    node: 'n1',
    nodeName: 'Review',
    type: 'agent',
    status: 'done',
    result: { summary: 'Good' },
    session: 'A',
    startedAt: '2026-12-11T00:00:00.000Z',
    endedAt: '2026-12-11T00:01:00.000Z',
    ...patch,
  };
}

/** Directory housing workflow task folders. */
const tasksDir = (workflow = 'review') => join(workflowsDir, workflow, 'tasks');
/** Task folder */
const taskDir = (id: string, workflow = 'review') =>
  join(tasksDir(workflow), id);
const taskFile = (id: string, workflow = 'review') =>
  join(taskDir(id, workflow), 'task.json');
const runsFile = (id: string) => join(taskDir(id), 'runs.jsonl');
const eventsFile = (id: string) => join(taskDir(id), 'events.jsonl');

/** What `task.json` stores. The file path provides the ID and workflow. */
function stored(record: TaskRecord): Partial<TaskRecord> {
  const copy: Partial<TaskRecord> = { ...record };
  delete copy.id;
  delete copy.workflow;
  return copy;
}

/** Create a task folder without going through a repository. Set the path using the workflow and task ID. */
async function seed(record: TaskRecord, runs: RunRecord[] = []) {
  await mkdir(taskDir(record.id, record.workflow), { recursive: true });
  await writeFile(
    taskFile(record.id, record.workflow),
    JSON.stringify(stored(record)),
  );
  if (runs.length > 0) {
    const lines = runs.map((item) => `${JSON.stringify(item)}\n`);
    await writeFile(
      join(taskDir(record.id, record.workflow), 'runs.jsonl'),
      lines.join(''),
    );
  }
}

async function readJson(file: string): Promise<unknown> {
  return JSON.parse(await readFile(file, 'utf8'));
}

async function readLines(file: string): Promise<unknown[]> {
  const text = await readFile(file, 'utf8');
  expect(text.endsWith('\n')).toBe(true);
  return text
    .split('\n')
    .filter((line) => line !== '')
    .map((line) => JSON.parse(line) as unknown);
}

it('refuses to remove a task through a replaced tasks folder', async () => {
  await seed(task('selected', { status: 'finished', reason: 'closed' }));
  const store = await reopen();
  const moved = join(home, 'elsewhere');
  await rename(tasksDir(), moved);
  await symlink(moved, tasksDir(), 'junction');
  await expect(store.removeTask('selected')).rejects.toThrow(
    'linked task directory',
  );
  expect(await readdir(moved)).toEqual(['selected']);
  expect(store.get('selected')).toBeDefined();
});

describe('load', () => {
  it('returns no task if work folder does not exist', async () => {
    const store = open();
    await store.load();
    expect(store.list()).toEqual([]);
    expect(store.skipped).toEqual([]);
  });

  it('reads task.json and runs.jsonl from all workflow folders', async () => {
    await seed(task('a'), [run('r1'), run('r2', { status: 'failed' })]);
    await seed(task('b', { status: 'finished', reason: 'done' }));
    await seed(task('c', { workflow: 'develop' }));
    const store = await reopen();
    expect(store.get('a')).toEqual(
      task('a', { improvementAt: run('r2').endedAt }),
    );
    expect(store.get('b')).toEqual(
      task('b', { status: 'finished', reason: 'done' }),
    );
    expect(store.get('c')).toEqual(task('c', { workflow: 'develop' }));
    expect(store.runs('a')).toEqual([
      run('r1'),
      run('r2', { status: 'failed' }),
    ]);
    expect(store.runs('b')).toEqual([]);
  });

  it('recovers a legacy intervention but excludes answers and unrequested stops', async () => {
    for (const id of ['message', 'answer', 'rerun', 'interrupted']) {
      await seed(task(id, { status: 'finished', reason: 'done' }));
      const events = [
        {
          kind: 'status',
          status: id === 'answer' ? 'action-required' : 'running',
        },
        id === 'rerun' || id === 'interrupted'
          ? { kind: 'human', action: id === 'rerun' ? 'rerun' : 'interrupt' }
          : { kind: 'user', text: 'example' },
      ];
      await writeFile(
        eventsFile(id),
        events
          .map((e) => JSON.stringify({ ...e, at: task(id).createdAt }))
          .join('\n'),
      );
    }
    const store = await reopen();
    expect(store.get('message')?.improvementAt).toBe(task('message').createdAt);
    expect(store.get('rerun')?.improvementAt).toBe(task('rerun').createdAt);
    expect(store.get('answer')?.improvementAt).toBeUndefined();
    expect(store.get('interrupted')?.improvementAt).toBeUndefined();
  });

  it('fills in id and workflow from path, ignores values in task.json', async () => {
    await mkdir(taskDir('a', 'develop'), { recursive: true });
    await writeFile(
      taskFile('a', 'develop'),
      JSON.stringify({ ...task('other'), workflow: 'review' }),
    );
    const store = await reopen();
    expect(store.list()).toEqual([
      task('a', { workflow: 'develop', title: 'Task other' }),
    ]);
    expect(store.get('other')).toBeUndefined();
  });

  it('does not read or delete old structure (tasks/, workspaces/ in data folder)', async () => {
    const legacy = join(home, 'tasks', 't-1');
    await mkdir(legacy, { recursive: true });
    await writeFile(join(legacy, 'task.json'), JSON.stringify(task('t-1')));
    await mkdir(join(home, 'workspaces', 't-1'), { recursive: true });
    const store = await reopen();
    expect(store.list()).toEqual([]);
    expect(store.skipped).toEqual([]);
    await store.create(task('a'));
    expect(await readdir(legacy)).toEqual(['task.json']);
    expect(await readdir(join(home, 'workspaces'))).toEqual(['t-1']);
  });

  it('keeps old state values unchanged as read', async () => {
    await seed({ ...task('a'), status: 'asking' } as unknown as TaskRecord);
    const store = await reopen();
    expect(store.get('a')?.status).toBe('asking');
  });

  it('orders tasks by creation time, earliest first, regardless of workflow', async () => {
    await seed(task('a', { createdAt: '2026-12-11T00:00:02.000Z' }));
    await seed(
      task('b', { workflow: 'z', createdAt: '2026-12-11T00:00:01.000Z' }),
    );
    await seed(
      task('c', { workflow: 'a', createdAt: '2026-12-11T00:00:03.000Z' }),
    );
    const store = await reopen();
    expect(store.list().map((item) => item.id)).toEqual(['b', 'a', 'c']);
  });

  it('skips tasks without task.json or corrupted folders and reports {workflow}/{task}', async () => {
    await seed(task('good'));
    await mkdir(taskDir('empty'), { recursive: true });
    await mkdir(taskDir('broken'));
    await writeFile(taskFile('broken'), '{ "status": "running", ');
    await mkdir(taskDir('not-object'));
    await writeFile(taskFile('not-object'), '3');
    await mkdir(taskDir('no-status'));
    await writeFile(taskFile('no-status'), '{}');
    const store = await reopen();
    expect(store.list()).toEqual([task('good')]);
    expect([...store.skipped].sort()).toEqual([
      'review/broken',
      'review/empty',
      'review/no-status',
      'review/not-object',
    ]);
  });

  it('when task ID overlaps across workflows, only reads the first one by name order and skips the rest', async () => {
    await seed(task('a', { workflow: 'develop' }));
    await seed(task('a', { workflow: 'review', title: 'After' }));
    const store = await reopen();
    expect(store.list()).toEqual([task('a', { workflow: 'develop' })]);
    expect(store.skipped).toEqual(['review/a']);
  });

  it('ignores files, hidden items, and tasks folder not in workflow folder', async () => {
    await seed(task('a'));
    await writeFile(join(tasksDir(), '.DS_Store'), '');
    await writeFile(join(workflowsDir, '.DS_Store'), '');
    await mkdir(join(workflowsDir, 'empty-workflow'));
    await writeFile(
      join(workflowsDir, 'empty-workflow', 'workflow.json'),
      '{}',
    );
    const store = await reopen();
    expect(store.list()).toEqual([task('a')]);
    expect(store.skipped).toEqual([]);
  });

  it('removes the last line written in runs.jsonl', async () => {
    await seed(task('a'), [run('r1')]);
    await writeFile(
      runsFile('a'),
      `${JSON.stringify(run('r1'))}\n{"run":"r2","no`,
    );
    const store = await reopen();
    expect(store.runs('a')).toEqual([run('r1')]);
  });

  it('does not read events.jsonl', async () => {
    await seed(task('a'));
    // Place a folder instead of a file at the file location to cause an error when attempting to read.
    await mkdir(eventsFile('a'));
    const store = await reopen();
    expect(store.list()).toEqual([task('a')]);
    expect(store.skipped).toEqual([]);
  });

  it('restores file to its current state when called again', async () => {
    await seed(task('a'));
    const store = await reopen();
    await rm(taskDir('a'), { recursive: true });
    await seed(task('b'));
    await store.load();
    expect(store.list()).toEqual([task('b')]);
  });
});

describe('retrieves', () => {
  it('missing task is undefined and execution history is empty', async () => {
    const store = await reopen();
    expect(store.get('nope')).toBeUndefined();
    expect(store.runs('nope')).toEqual([]);
  });

  it('even if returned value is modified, repository does not change', async () => {
    await seed(task('a'), [run('r1')]);
    const store = await reopen();

    const got = store.get('a')!;
    got.status = 'finished';
    (got.input as { pr: string }).pr = 'Fixed';
    store.list()[0]!.title = 'Fixed';
    store.list().pop();
    const runs = store.runs('a');
    runs[0]!.status = 'cancelled';
    runs.push(run('r9'));

    expect(store.get('a')).toEqual(task('a'));
    expect(store.list()).toEqual([task('a')]);
    expect(store.runs('a')).toEqual([run('r1')]);
  });

  it('workspace is in workspace/ inside task folder, throws if no task exists', async () => {
    await seed(task('a', { workflow: 'develop' }));
    const store = await reopen();
    expect(store.workspaceDir('a')).toBe(
      join(workflowsDir, 'develop', 'tasks', 'a', 'workspace'),
    );
    expect(() => store.workspaceDir('nope')).toThrow(/nope/);
  });
});

describe('create', () => {
  it('creates task and workspace folders under workflow folder, writes task.json with ID and no workflow', async () => {
    const store = open();
    await store.create(task('a'));
    expect(await readJson(taskFile('a'))).toEqual(stored(task('a')));
    expect((await readdir(taskDir('a'))).sort()).toEqual([
      'task.json',
      'workspace',
    ]);
    expect(store.workspaceDir('a')).toBe(join(taskDir('a'), 'workspace'));
    expect((await stat(store.workspaceDir('a'))).isDirectory()).toBe(true);
    expect(await readdir(home)).toEqual(['workflows']);
  });

  it('retrieves immediately without waiting', async () => {
    const store = open();
    const created = store.create(task('a'));
    expect(store.get('a')).toEqual(task('a'));
    expect(store.list()).toEqual([task('a')]);
    await created;
  });

  it('restores a plan saved before workflow icons were required without rewriting it', async () => {
    await seed(task('old'));
    const file = join(taskDir('old'), 'plan.json');
    const plan = workflow([agentNode('draft')]);
    const saved = JSON.stringify({ ...plan, ui: undefined });
    await writeFile(file, saved);
    expect((await reopen()).plan('old')).toEqual(plan);
    expect(await readFile(file, 'utf8')).toBe(saved);
  });

  it('returns the created task when reloaded', async () => {
    const store = open();
    await store.create(task('a'));
    await store.create(task('b', { input: 'text' }));
    const reopened = await reopen();
    expect(reopened.list()).toEqual([task('a'), task('b', { input: 'text' })]);
  });

  it('keeps the original task when recreated with the same ID', async () => {
    const store = open();
    await store.create(task('a'));
    await expect(store.create(task('a', { title: 'Again' }))).rejects.toThrow(
      /a/,
    );
    expect(store.get('a')).toEqual(task('a'));
    expect(await readJson(taskFile('a'))).toEqual(stored(task('a')));
  });

  it('prevents creation with a task ID from another workflow', async () => {
    const store = open();
    await store.create(task('a'));
    await expect(
      store.create(task('a', { workflow: 'develop' })),
    ).rejects.toThrow(/a/);
    expect(store.get('a')).toEqual(task('a'));
  });

  it('prevents creation with a folder ID that was skipped', async () => {
    await mkdir(taskDir('broken'), { recursive: true });
    await writeFile(eventsFile('broken'), '{"seq":1}\n');
    const store = await reopen();
    await expect(store.create(task('broken'))).rejects.toThrow();
    expect(store.get('broken')).toBeUndefined();
    expect(await readdir(taskDir('broken'))).toEqual(['events.jsonl']);
  });

  it.each(['', '.', '..', '../a', 'a/b', 'a\\b'])(
    'throws when invalid task or workflow ID %j is provided as folder name',
    async (id) => {
      const store = open();
      await expect(store.create(task(id))).rejects.toThrow();
      await expect(store.create(task('a', { workflow: id }))).rejects.toThrow();
      expect(store.list()).toEqual([]);
      await expect(readdir(home)).resolves.toEqual([]);
    },
  );

  it('keeps the repository unchanged even if the passed object is modified later', async () => {
    const store = open();
    const record = task('a');
    const created = store.create(record);
    record.status = 'finished';
    await created;
    expect(store.get('a')).toEqual(task('a'));
    expect(await readJson(taskFile('a'))).toEqual(stored(task('a')));
  });
});

describe('save', () => {
  it('returns the task immediately after directly updating task.json', async () => {
    const store = open();
    await store.create(task('a'));
    const saving = store.save(
      task('a', {
        status: 'stopped',
        reason: 'error',
        error: {
          code: 'NODE_NOT_FOUND',
          message: 'No such node: review',
          params: { node: 'review' },
        },
      }),
    );
    expect(store.get('a')).toMatchObject({
      status: 'stopped',
      reason: 'error',
    });
    await saving;
    expect(await readJson(taskFile('a'))).toEqual(
      stored(
        task('a', {
          status: 'stopped',
          reason: 'error',
          error: {
            code: 'NODE_NOT_FOUND',
            message: 'No such node: review',
            params: { node: 'review' },
          },
        }),
      ),
    );
  });

  it('keeps the workflow unchanged and the folder as original', async () => {
    const store = open();
    await store.create(task('a'));
    await store.save(task('a', { workflow: 'develop', title: 'Fixed' }));
    expect(store.get('a')).toEqual(task('a', { title: 'Fixed' }));
    expect(await readJson(taskFile('a'))).toEqual(
      stored(task('a', { title: 'Fixed' })),
    );
    expect(await readdir(workflowsDir)).toEqual(['review']);
  });

  it('keeps the items in the order they were called, with the last one remaining', async () => {
    const store = open();
    await store.create(task('a'));
    void store.save(task('a', { status: 'running' }));
    void store.save(
      task('a', { status: 'action-required', reason: 'question' }),
    );
    await store.save(task('a', { status: 'finished', reason: 'done' }));
    expect(await readJson(taskFile('a'))).toEqual(
      stored(task('a', { status: 'finished', reason: 'done' })),
    );
    expect((await reopen()).get('a')).toMatchObject({
      status: 'finished',
      reason: 'done',
    });
  });

  it('throws for a non-existent task', async () => {
    const store = open();
    await expect(store.save(task('nope'))).rejects.toThrow(/nope/);
  });

  it('reads progress and cost together and preserves the original task.json if values are missing', async () => {
    const store = open();
    await store.create(task('old'));
    await store.create(task('new'));
    const fresh = task('new', {
      progress: { done: 1, total: 3 },
      costUsd: 0.42,
    });
    await store.save(fresh);

    const reopened = await reopen();
    expect(reopened.get('old')).toEqual(task('old'));
    expect(reopened.get('new')).toEqual(fresh);
  });
});

describe('setLast', () => {
  const last = (text: string, at = '2026-12-11T00:00:05.000Z') =>
    ({ kind: 'text', text, at }) as const;

  it('updates only the memory summary while keeping updatedAt unchanged and saves the file on next save', async () => {
    const store = open();
    await store.create(task('a'));

    store.setLast('a', last('I will take a look'));
    await store.flush();

    expect(store.get('a')).toEqual(
      task('a', { last: last('I will take a look') }),
    );
    expect(await readJson(taskFile('a'))).toEqual(stored(task('a')));

    await store.save(
      task('a', { status: 'action-required', reason: 'question' }),
    );
    expect(await readJson(taskFile('a'))).toEqual(
      stored(
        task('a', {
          status: 'action-required',
          reason: 'question',
          last: last('I will take a look'),
        }),
      ),
    );
    expect((await reopen()).get('a')?.last).toEqual(last('I will take a look'));
  });

  it('keeps the memory summary even if the saved task was read before updating the summary', async () => {
    const store = open();
    await store.create(task('a'));
    store.setLast('a', last('First text'));
    const held = store.get('a')!;
    store.setLast('a', last('Second text', '2026-12-11T00:00:09.000Z'));

    await store.save({
      ...held,
      status: 'action-required',
      reason: 'question',
    });

    expect(store.get('a')?.last).toEqual(
      last('Second text', '2026-12-11T00:00:09.000Z'),
    );
    expect(await readJson(taskFile('a'))).toMatchObject({
      status: 'action-required',
      reason: 'question',
      last: last('Second text', '2026-12-11T00:00:09.000Z'),
    });
  });

  it('if a pending write exists, writes the summary along with it', async () => {
    const store = open();
    await store.create(task('a'));
    const saving = store.save(
      task('a', { status: 'action-required', reason: 'question' }),
    );
    store.setLast('a', last('Question'));
    await saving;

    expect(await readJson(taskFile('a'))).toEqual(
      stored(
        task('a', {
          status: 'action-required',
          reason: 'question',
          last: last('Question'),
        }),
      ),
    );
  });

  it('does nothing if the task does not exist', () => {
    const store = open();
    expect(() => store.setLast('nope', last('text'))).not.toThrow();
    expect(store.get('nope')).toBeUndefined();
  });
});

describe('appendRun', () => {
  it('appends one line at a time to runs.jsonl and immediately retrieves it', async () => {
    const store = open();
    await store.create(task('a'));
    const first = store.appendRun('a', run('r1'));
    expect(store.runs('a')).toEqual([run('r1')]);
    await first;
    await store.appendRun('a', run('r2', { status: 'cancelled' }));
    expect(await readLines(runsFile('a'))).toEqual([
      run('r1'),
      run('r2', { status: 'cancelled' }),
    ]);
    expect((await reopen()).runs('a')).toEqual([
      run('r1'),
      run('r2', { status: 'cancelled' }),
    ]);
  });

  it('if the file ends with a truncated line, modifies and writes the line', async () => {
    await seed(task('a'));
    await writeFile(runsFile('a'), `${JSON.stringify(run('r1'))}\n{"run":"r`);
    const store = await reopen();
    await store.appendRun('a', run('r2'));
    expect((await reopen()).runs('a')).toEqual([run('r1'), run('r2')]);
  });

  it('throws if the task does not exist', async () => {
    const store = open();
    await expect(store.appendRun('nope', run('r1'))).rejects.toThrow(/nope/);
  });
});

describe('appendEvent', () => {
  const now = () => new Date('2026-12-11T01:02:03.000Z');

  it('appends seq and at to events.jsonl and returns the appended value', async () => {
    const store = open(now);
    await store.create(task('a'));
    const first = await store.appendEvent('a', {
      kind: 'human',
      action: 'proceed',
      run: 'r1',
      node: 'n1',
    });
    const second = await store.appendEvent('a', {
      kind: 'status',
      status: 'finished',
      reason: 'done',
    });
    expect(first).toEqual({
      seq: 1,
      at: '2026-12-11T01:02:03.000Z',
      kind: 'human',
      action: 'proceed',
      run: 'r1',
      node: 'n1',
    });
    expect(second.seq).toBe(2);
    expect(await readLines(eventsFile('a'))).toEqual([first, second]);
  });

  it('assigns numbers in the order they were requested without waiting', async () => {
    const store = open(now);
    await store.create(task('a'));
    const actions = ['proceed', 'rerun', 'close'] as const;
    const appended = await Promise.all(
      actions.map((action) =>
        store.appendEvent('a', { kind: 'human', action }),
      ),
    );
    expect(appended.map((event) => [event.seq, event.kind])).toEqual([
      [1, 'human'],
      [2, 'human'],
      [3, 'human'],
    ]);
    expect(
      (await store.events('a')).map((event) =>
        event.kind === 'human' ? event.action : null,
      ),
    ).toEqual(['proceed', 'rerun', 'close']);
  });

  it('returns next number after existing record when restarted', async () => {
    const store = open(now);
    await store.create(task('a'));
    await store.appendEvent('a', { kind: 'human', action: 'proceed' });
    await store.appendEvent('a', { kind: 'human', action: 'rerun' });
    const reopened = await reopen();
    const next = await reopened.appendEvent('a', {
      kind: 'human',
      action: 'close',
    });
    expect(next.seq).toBe(3);
  });

  it('throws when task does not exist', async () => {
    const store = open();
    await expect(
      store.appendEvent('nope', { kind: 'human', action: 'close' }),
    ).rejects.toThrow(/nope/);
  });
});

describe('events', () => {
  it('returns empty array when no record exists', async () => {
    const store = open();
    await store.create(task('a'));
    expect(await store.events('a')).toEqual([]);
    expect(await store.events('nope')).toEqual([]);
  });

  it('returns only sequence numbers greater than afterSeq', async () => {
    const store = open();
    await store.create(task('a'));
    for (const action of ['proceed', 'rerun', 'close'] as const) {
      void store.appendEvent('a', { kind: 'human', action });
    }
    const events: TaskEvent[] = await store.events('a', 1);
    expect(events.map((event) => event.seq)).toEqual([2, 3]);
  });
});

describe('flush', () => {
  it('waits until all pending writes are completed', async () => {
    const store = open();
    void store.create(task('a'));
    void store.save(task('a', { status: 'finished', reason: 'done' }));
    void store.appendRun('a', run('r1'));
    void store.appendEvent('a', { kind: 'human', action: 'close' });
    await store.flush();
    expect(await readJson(taskFile('a'))).toEqual(
      stored(task('a', { status: 'finished', reason: 'done' })),
    );
    expect(await readLines(runsFile('a'))).toEqual([run('r1')]);
    expect(await readLines(eventsFile('a'))).toHaveLength(1);
  });

  it('completes even if some writes fail', async () => {
    const store = open();
    await store.create(task('a'));
    // Place a folder instead of a file at the record location to prevent additional entries from succeeding.
    await mkdir(runsFile('a'));
    const failed = store.appendRun('a', run('r1'));
    await expect(store.flush()).resolves.toBeUndefined();
    await expect(failed).rejects.toThrow();
  });
});

describe('removeWorkflow', () => {
  it("removes the workflow's tasks from memory and deletes the tasks folder. Other workflows remain unchanged", async () => {
    const store = open();
    await store.create(task('a'));
    await store.create(task('b'));
    await store.create(task('c', { workflow: 'develop' }));
    await writeFile(join(workflowsDir, 'review', 'workflow.json'), '{}');

    const removing = store.removeWorkflow('review');
    expect(store.list().map((item) => item.id)).toEqual(['c']);
    expect(store.get('a')).toBeUndefined();
    expect(() => store.workspaceDir('a')).toThrow();
    await removing;

    expect(await readdir(join(workflowsDir, 'review'))).toEqual([
      'workflow.json',
    ]);
    expect((await reopen()).list()).toEqual([
      task('c', { workflow: 'develop' }),
    ]);
  });

  it('does not recreate the folder after pending writes are done', async () => {
    const store = open();
    void store.create(task('a'));
    void store.save(task('a', { status: 'finished', reason: 'done' }));
    void store.appendRun('a', run('r1'));
    void store.appendEvent('a', { kind: 'human', action: 'close' });
    await store.removeWorkflow('review');
    await store.flush();
    expect(await readdir(workflowsDir)).toEqual(['review']);
    expect(await readdir(join(workflowsDir, 'review'))).toEqual([]);
  });

  it('throws when attempting to write to a deleted task', async () => {
    const store = open();
    await store.create(task('a'));
    await store.removeWorkflow('review');
    await expect(store.save(task('a'))).rejects.toThrow(/a/);
    await expect(store.appendRun('a', run('r1'))).rejects.toThrow(/a/);
    await expect(
      store.appendEvent('a', { kind: 'human', action: 'close' }),
    ).rejects.toThrow(/a/);
  });

  it('skips workflows with no tasks and throws on invalid folder ID', async () => {
    const store = open();
    await expect(store.removeWorkflow('review')).resolves.toBeUndefined();
    await expect(store.removeWorkflow('..')).rejects.toThrow();
  });
});
