import { writeFileAtomic } from '../files.js';
import {
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rm,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { deferred } from '../test-support/test-engine.js';
import {
  createPluginDataStore,
  type PluginDataStoreOptions,
} from './plugin-data.js';
import type { PluginDataStore } from './types.js';

/** `{data folder}/plugins` */
let dir: string;
let logs: string[];
/** Test data is stored in a temporary repository. Before deleting the folder, any pending writes are completed. */
let opened: PluginDataStore[];

beforeEach(async () => {
  dir = join(await mkdtemp(join(tmpdir(), 'yes-chef-plugin-data-')), 'plugins');
  logs = [];
  opened = [];
});

afterEach(async () => {
  await Promise.all(opened.map((store) => store.flush()));
  await rm(join(dir, '..'), { recursive: true, force: true });
});

function open(options: Partial<PluginDataStoreOptions> = {}) {
  const store = createPluginDataStore({
    dir,
    now: () => new Date('2026-12-13T01:02:03.004Z'),
    log: (message) => logs.push(message),
    ...options,
  });
  opened.push(store);
  return store;
}

/** The `store.json` file in the plugins folder */
const storeFile = (id = 'telegram') => join(dir, id, 'store.json');

async function saved(id = 'telegram'): Promise<unknown> {
  return JSON.parse(await readFile(storeFile(id), 'utf8'));
}

describe('keeps plugin repository', () => {
  it('keeps store.json in plugin folder and leaves old plugin-data folder untouched', async () => {
    const home = join(dir, '..');
    await mkdir(join(home, 'plugin-data'));
    await writeFile(
      join(home, 'plugin-data', 'telegram.json'),
      JSON.stringify({ version: 1, values: { old: 1 } }),
    );
    const store = open();

    expect(await store.of('telegram').get('old')).toBeUndefined();
    await store.of('telegram').set('k', 1);
    await store.flush();

    expect(await readdir(join(dir, 'telegram'))).toEqual(['store.json']);
    expect(await saved()).toEqual({ version: 1, values: { k: 1 } });
    expect(await readdir(join(home, 'plugin-data'))).toEqual(['telegram.json']);
  });

  it('keeps setting a value and reading it and removing it. Missing keys return undefined', async () => {
    const store = open().of('telegram');

    expect(await store.get('offset')).toBeUndefined();
    await store.set('offset', 6);
    await store.set('hub', { questions: ['42:900'], ok: true, none: null });
    expect(await store.get('offset')).toBe(6);
    expect(await store.get('hub')).toEqual({
      questions: ['42:900'],
      ok: true,
      none: null,
    });
    await store.delete('offset');
    await store.delete('missing key');
    expect(await store.get('offset')).toBeUndefined();
  });

  it('keeps the set value and returned value as copies so modifying one does not affect the stored value', async () => {
    const store = open().of('telegram');
    const value = { list: [1, 2] };
    await store.set('k', value);
    value.list.push(3);
    const read = (await store.get('k')) as { list: number[] };
    read.list.push(4);

    expect(await store.get('k')).toEqual({ list: [1, 2] });
  });

  it('keeps one file per plugin ID and reads it again from the new repository', async () => {
    const first = open();
    await first.of('telegram').set('hub:1', { offset: 6 });
    await first.of('github').set('hub:1', 'other');
    await first.flush();

    expect(await saved('telegram')).toEqual({
      version: 1,
      values: { 'hub:1': { offset: 6 } },
    });
    const second = open();
    expect(await second.of('telegram').get('hub:1')).toEqual({ offset: 6 });
    expect(await second.of('github').get('hub:1')).toBe('other');
    // The same plugin belongs to the same repository.
    expect(second.of('telegram')).toBe(second.of('telegram'));
  });

  it('keeps aggregating values written sequentially and the last value remains in the file', async () => {
    const writes: string[] = [];
    const store = open({
      write: async (file, text) => {
        writes.push(text);
        await writeFileAtomic(file, text);
      },
    });
    const plugin = store.of('telegram');
    await plugin.get('k');
    await Promise.all([
      plugin.set('k', 1),
      plugin.set('k', 2),
      plugin.set('other', true),
      plugin.set('k', 3),
    ]);
    await store.flush();

    expect(writes).toHaveLength(1);
    expect(await saved()).toEqual({
      version: 1,
      values: { k: 3, other: true },
    });
  });

  it('keeps writing the changed value once after the write operation finishes', async () => {
    const gate = deferred<void>();
    const writes: string[] = [];
    const store = open({
      write: async (file, text) => {
        writes.push(text);
        if (writes.length === 1) await gate.promise;
        await writeFileAtomic(file, text);
      },
    });
    const plugin = store.of('telegram');
    await plugin.set('k', 1);
    await Promise.resolve();
    await plugin.set('k', 2);
    await plugin.set('k', 3);
    expect(writes).toHaveLength(1);
    gate.resolve();
    await store.flush();

    expect(writes).toHaveLength(2);
    expect(await saved()).toEqual({ version: 1, values: { k: 3 } });
  });

  it('keeps writing to a temporary file, renaming it to replace, and does not leave the temporary file', async () => {
    const store = open();
    await mkdir(join(dir, 'telegram'), { recursive: true });
    await writeFile(
      storeFile(),
      JSON.stringify({ version: 1, values: { old: 1 } }),
    );
    await store.of('telegram').set('k', 1);
    await store.flush();

    expect(await readdir(join(dir, 'telegram'))).toEqual(['store.json']);
    expect(await saved()).toEqual({ version: 1, values: { old: 1, k: 1 } });
  });

  it('returns values not yet stored in the file during read', async () => {
    const store = open();
    const plugin = store.of('telegram');
    void plugin.set('k', 1);
    void plugin.set('k', 2);
    await store.flush();

    expect(await saved()).toEqual({ version: 1, values: { k: 2 } });
  });

  it('keeps uncommitted values and writes them in the next flush', async () => {
    let fail = true;
    const store = open({
      write: async (file, text) => {
        if (fail) throw new Error('Disk full');
        await writeFileAtomic(file, text);
      },
    });
    await store.of('telegram').set('k', 1);
    await store.flush();
    expect(logs.length).toBeGreaterThan(0);
    for (const message of logs) {
      expect(message).toContain(
        'Could not write the storage file for plugin telegram',
      );
    }
    fail = false;
    await store.flush();

    expect(await saved()).toEqual({ version: 1, values: { k: 1 } });
  });

  it.each([
    ['undefined', undefined, 'undefined'],
    ['function', () => 1, 'function'],
    ['bigint', 1n, 'bigint'],
    ['NaN', Number.NaN, 'NaN'],
    ['Infinity', Number.POSITIVE_INFINITY, 'Infinity'],
    ['Date', new Date(0), 'Date'],
    ['Map', new Map(), 'Map'],
    ['undefined array item', [1, undefined], 'value[1]'],
    // Work around ESLint's `no-sparse-arrays` by creating an empty slot.
    [
      'array hole',
      Object.assign(new Array<number>(3), { 0: 1, 2: 3 }),
      'value[1]',
    ],
    ['function property', { a: { b: () => 1 } }, 'value.a.b'],
  ])(
    'rejects non-JSON input (%s) without storing it',
    async (_name, value, where) => {
      const store = open().of('telegram');

      await expect(store.set('k', value as never)).rejects.toThrow(
        /accepts only JSON values/,
      );
      await expect(store.set('k', value as never)).rejects.toThrow(where);
      expect(await store.get('k')).toBeUndefined();
    },
  );

  it('throws on circular references but accepts the same object multiple times', async () => {
    const store = open().of('telegram');
    const loop: Record<string, unknown> = {};
    loop['self'] = loop;
    const shared = { n: 1 };

    await expect(store.set('loop', loop as never)).rejects.toThrow(
      /circular reference/,
    );
    await store.set('shared', { a: shared, b: [shared] });
    expect(await store.get('shared')).toEqual({ a: { n: 1 }, b: [{ n: 1 }] });
  });

  it('omits undefined object properties like JSON and includes __proto__ as a value', async () => {
    const store = open().of('telegram');
    await store.set('k', JSON.parse('{"a":1,"__proto__":{"x":1}}') as never);
    await store.set('u', { a: 1, b: undefined } as never);

    expect(await store.get('u')).toEqual({ a: 1 });
    const read = (await store.get('k')) as Record<string, unknown>;
    expect(Object.getPrototypeOf(read)).toBe(Object.prototype);
    expect(Object.keys(read)).toEqual(['a', '__proto__']);
  });

  it.each(['', 1])('throws when the key is %j', async (key) => {
    const store = open().of('telegram');

    await expect(store.get(key as never)).rejects.toThrow(
      /keys must be nonempty strings/,
    );
    await expect(store.set(key as never, 1)).rejects.toThrow(/keys/);
    await expect(store.delete(key as never)).rejects.toThrow(/keys/);
  });

  it.each(['', '.', '..', 'a/b', 'a\\b'])(
    'rejects plugin IDs that are invalid as folder names (%j)',
    (id) => {
      expect(() => open().of(id)).toThrow(/Invalid plugin ID/);
    },
  );

  it('moves corrupted files and starts with an empty repository', async () => {
    await mkdir(join(dir, 'telegram'), { recursive: true });
    await writeFile(storeFile(), '{ corrupt');
    const store = open();

    expect(await store.of('telegram').get('k')).toBeUndefined();
    expect((await readdir(join(dir, 'telegram'))).sort()).toEqual([
      'store.json.broken-2026-12-13T01-02-03-004Z',
    ]);
    expect(logs).toEqual([
      expect.stringContaining('started with empty storage'),
    ]);
    await store.of('telegram').set('k', 1);
    await store.flush();
    expect(await saved()).toEqual({ version: 1, values: { k: 1 } });
  });
});

it('does not overwrite previous files when relocating a corrupted plugin repository at the same time', async () => {
  const root = join(dir, 'telegram');
  await mkdir(root, { recursive: true });
  for (const body of ['first', 'second']) {
    await writeFile(storeFile(), body);
    await open().of('telegram').get('key');
  }
  const files = await readdir(root);
  expect(files).toHaveLength(2);
  const contents = await Promise.all(
    files.map((file) => readFile(join(root, file), 'utf8')),
  );
  expect(contents.sort()).toEqual(['first', 'second']);
});
