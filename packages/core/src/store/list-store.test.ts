import {
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rm,
  stat,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createListStore } from './list-store.js';
import type { StoredList } from '../records.js';

/** `{data folder}/workflows` */
let dir: string;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'yes-chef-lists-'));
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

const list: StoredList = {
  items: [
    { id: 'PR-1', title: 'Fix payment retry', data: { pr: 'https://pr/1' } },
    { id: 'PR-2', title: 'PR-2', data: 'https://pr/2' },
  ],
  fetchedAt: '2026-12-11T00:00:00.000Z',
};

/** The `list.json` file in the triggers folder */
const listFile = (workflow: string, trigger: string) =>
  join(dir, workflow, 'triggers', trigger, 'list.json');

describe("trigger's list", () => {
  it('is null if never fetched', async () => {
    const store = createListStore(join(dir, 'never-created'));
    expect(await store.get('review', 't1')).toBeNull();
  });

  it('returns the saved list unchanged', async () => {
    const store = createListStore(dir);
    await store.set('review', 't1', list);
    expect(await store.get('review', 't1')).toEqual(list);
  });

  it('stores in workflow folder triggers/{trigger ID}/list.json', async () => {
    const store = createListStore(dir);
    await store.set('review', 't1', list);
    expect(
      JSON.parse(await readFile(listFile('review', 't1'), 'utf8')),
    ).toEqual(list);
    expect(await readdir(join(dir, 'review'))).toEqual(['triggers']);
    expect(await readdir(join(dir, 'review', 'triggers', 't1'))).toEqual([
      'list.json',
    ]);
  });

  it('does not use cache folder', async () => {
    const store = createListStore(join(dir, 'workflows'));
    await store.set('review', 't1', list);
    expect(await readdir(dir)).toEqual(['workflows']);
  });

  it('keeps separate for each workflow and trigger', async () => {
    const store = createListStore(dir);
    const other: StoredList = { items: [], fetchedAt: list.fetchedAt };
    await store.set('review', 't1', list);
    await store.set('review', 't2', other);
    await store.set('develop', 't1', other);
    expect(await store.get('review', 't1')).toEqual(list);
    expect(await store.get('review', 't2')).toEqual(other);
    expect(await store.get('develop', 't1')).toEqual(other);
  });

  it('updates to new list on re-save', async () => {
    const store = createListStore(dir);
    const newer: StoredList = {
      items: [{ id: 'PR-3', title: 'New item', data: null }],
      fetchedAt: '2026-12-12T00:00:00.000Z',
    };
    await store.set('review', 't1', list);
    await store.set('review', 't1', newer);
    expect(await store.get('review', 't1')).toEqual(newer);
  });

  it('returns saved list when reloaded', async () => {
    await createListStore(dir).set('review', 't1', list);
    expect(await createListStore(dir).get('review', 't1')).toEqual(list);
  });

  it("stores new item's baseline left by cron", async () => {
    const store = createListStore(dir);
    const seen: StoredList = {
      ...list,
      seen: ['PR-1', 'PR-2'],
      seenSource: '{"values":["a"]}',
    };
    await store.set('review', 't1', seen);
    expect(await createListStore(dir).get('review', 't1')).toEqual(seen);
  });

  it('keeps only list reading when baseline is invalid and resets baseline', async () => {
    await mkdir(join(dir, 'review', 'triggers', 't1'), { recursive: true });
    await writeFile(
      listFile('review', 't1'),
      JSON.stringify({ ...list, seen: 'PR-1', seenSource: 3 }),
    );
    expect(await createListStore(dir).get('review', 't1')).toEqual(list);
  });

  it.each([
    ['invalid JSON', '{ "items": ['],
    ['non-object', '[]'],
    ['null', 'null'],
    ['no items array', '{"fetchedAt":"2026-12-11T00:00:00.000Z"}'],
    ['missing fetch time', '{"items":[]}'],
  ])('reads %s file as null', async (_, text) => {
    await mkdir(join(dir, 'review', 'triggers', 't1'), { recursive: true });
    await writeFile(listFile('review', 't1'), text);
    expect(await createListStore(dir).get('review', 't1')).toBeNull();
  });

  it.each(['', '.', '..', 'a/b', 'a\\b'])(
    'ignores ID %j pointing to different folder and throws on write',
    async (id) => {
      const store = createListStore(join(dir, 'workflows'));
      expect(await store.get(id, 't1')).toBeNull();
      expect(await store.get('review', id)).toBeNull();
      await expect(store.set(id, 't1', list)).rejects.toThrow();
      await expect(store.set('review', id, list)).rejects.toThrow();
      expect(() => store.workspaceDir(id, 't1')).toThrow();
      expect(await readdir(dir)).toEqual([]);
    },
  );
});

describe("agent's task directory for fetching list", () => {
  it('prepares before execution and maintains content in second trigger run', async () => {
    const store = createListStore(dir);
    const cwd = await store.prepareWorkspace('review', 't1');
    expect(cwd).toBe(store.workspaceDir('review', 't1'));
    await writeFile(join(cwd, 'state'), 'first');
    expect(await store.prepareWorkspace('review', 't1')).toBe(cwd);
    expect(await readFile(join(cwd, 'state'), 'utf8')).toBe('first');
    await expect(store.prepareWorkspace('review', '..')).rejects.toThrow();
  });

  it('keeps workspace/ under same trigger folder and does not create it', async () => {
    const store = createListStore(dir);
    const cwd = store.workspaceDir('review', 't1');
    expect(cwd).toBe(join(dir, 'review', 'triggers', 't1', 'workspace'));
    await expect(stat(cwd)).rejects.toThrow();
  });
});

describe('removeWorkflow', () => {
  it('removes trigger folder of that workflow exactly and leaves others unchanged', async () => {
    const store = createListStore(dir);
    await store.set('review', 't1', list);
    await mkdir(store.workspaceDir('review', 't1'));
    await store.set('develop', 't1', list);

    await store.removeWorkflow('review');

    expect(await store.get('review', 't1')).toBeNull();
    expect(await readdir(join(dir, 'review'))).toEqual([]);
    expect(await store.get('develop', 't1')).toEqual(list);
  });

  it('proceeds without trigger folder', async () => {
    await expect(
      createListStore(dir).removeWorkflow('review'),
    ).resolves.toBeUndefined();
  });

  it('returns a workflow ID pointing to a different folder', async () => {
    await expect(createListStore(dir).removeWorkflow('..')).rejects.toThrow();
  });
});
