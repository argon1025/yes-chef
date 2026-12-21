import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { LANGUAGES } from '../languages.js';
import { createConfigStore, DEFAULT_CONFIG } from './config-store.js';
import { CoreError } from '../errors.js';
import type { AppConfig } from './types.js';

let dir: string;
let file: string;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'yes-chef-config-'));
  file = join(dir, 'config.json');
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

async function readSaved(): Promise<unknown> {
  return JSON.parse(await readFile(file, 'utf8'));
}

describe('reads configuration', () => {
  it('uses default if file is missing and does not create the file', async () => {
    const store = await createConfigStore(file);
    expect(store.get()).toEqual(DEFAULT_CONFIG);
    expect(await readdir(dir)).toEqual([]);
  });

  it('overrides value in file on top of default value', async () => {
    await writeFile(file, JSON.stringify({ port: 5000, language: 'en' }));
    const store = await createConfigStore(file);
    expect(store.get()).toEqual({
      ...DEFAULT_CONFIG,
      port: 5000,
      language: 'en',
    });
  });

  it('discards unknown items', async () => {
    await writeFile(file, JSON.stringify({ port: 5000, unknown: 'value' }));
    const store = await createConfigStore(file);
    expect(store.get()).toEqual({ ...DEFAULT_CONFIG, port: 5000 });
  });

  it('handles non-JSON files without throwing and uses default value', async () => {
    await writeFile(file, '{ "port": 50');
    const store = await createConfigStore(file);
    expect(store.get()).toEqual(DEFAULT_CONFIG);
  });

  it.each(['[]', 'null', '"text"', '3'])(
    'uses default value if input is not a valid JSON %s',
    async (text) => {
      await writeFile(file, text);
      const store = await createConfigStore(file);
      expect(store.get()).toEqual(DEFAULT_CONFIG);
    },
  );

  it('only corrects misconfigured items and preserves others', async () => {
    await writeFile(
      file,
      JSON.stringify({
        port: 80,
        language: 'en',
        a2ui: 'yes',
        maxConcurrentAgents: 5,
      }),
    );
    const store = await createConfigStore(file);
    expect(store.get()).toEqual({
      ...DEFAULT_CONFIG,
      language: 'en',
      maxConcurrentAgents: 5,
    });
  });

  it('changes read configuration do not update repository settings', async () => {
    const store = await createConfigStore(file);
    const config = store.get();
    config.port = 1;
    expect(store.get()).toEqual(DEFAULT_CONFIG);
  });
});

describe('updates the settings', () => {
  it('loads dark theme when no theme is set and reads the selected theme ID again', async () => {
    await writeFile(file, JSON.stringify({ language: 'en' }));
    const store = await createConfigStore(file);
    expect(store.get().theme).toBe('dark');
    await store.update({ theme: 'light' });
    expect((await createConfigStore(file)).get()).toMatchObject({
      language: 'en',
      theme: 'light',
    });
  });

  it('persists sidebar order and folder colors independently of workflow membership', async () => {
    const store = await createConfigStore(file);
    expect(store.get().workflowOrder).toEqual([]);
    const workflowGroups = [
      { name: 'Reviews', color: 'violet', workflows: ['docs', 'pr'] },
    ];
    const workflowOrder = ['pr', 'docs', 'weekly'];
    await store.update({ workflowGroups });
    await store.update({ workflowOrder });
    expect((await createConfigStore(file)).get()).toMatchObject({
      workflowOrder,
      workflowGroups,
    });
  });

  it('workgroup is optional and empty groups are saved', async () => {
    const store = await createConfigStore(file);
    expect(store.get().workflowGroups).toEqual([]);
    const workflowGroups = [
      { name: 'Backend tasks', workflows: ['review', 'develop'] },
      { name: 'Docs', workflows: [] },
    ];
    await store.update({ workflowGroups });
    await store.update({ theme: 'light' });
    expect((await createConfigStore(file)).get().workflowGroups).toEqual(
      workflowGroups,
    );
  });

  it('updates only passed items and returns the changed settings', async () => {
    const store = await createConfigStore(file);
    const updated = await store.update({ port: 5001, a2ui: false });
    const expected = { ...DEFAULT_CONFIG, port: 5001, a2ui: false };
    expect(updated).toEqual(expected);
    expect(store.get()).toEqual(expected);
  });

  it('writes the full settings to a file without leaving a temporary file', async () => {
    const store = await createConfigStore(file);
    await store.update({ language: 'en' });
    expect(await readSaved()).toEqual({ ...DEFAULT_CONFIG, language: 'en' });
    expect(await readdir(dir)).toEqual(['config.json']);
  });

  it.each(LANGUAGES)(
    'saves the language as %s and reads it along with other settings when reloaded',
    async (language) => {
      const store = await createConfigStore(file);
      const updated = await store.update({
        port: 6000,
        language,
        a2ui: false,
        maxConcurrentAgents: 1,
      });
      expect(updated.language).toBe(language);
      expect((await createConfigStore(file)).get()).toEqual(updated);
    },
  );

  it('ignores unknown items the removed default agent is also ignored', async () => {
    const store = await createConfigStore(file);
    const patch = {
      port: 5002,
      unknown: 'value',
      defaultAgent: 'codex',
    } as Partial<AppConfig>;
    expect(await store.update(patch)).toEqual({
      ...DEFAULT_CONFIG,
      port: 5002,
    });
    expect(await readSaved()).toEqual({ ...DEFAULT_CONFIG, port: 5002 });
  });

  it('treats items with undefined values as not passed', async () => {
    const store = await createConfigStore(file);
    const updated = await store.update({ port: undefined, a2ui: false });
    expect(updated).toEqual({ ...DEFAULT_CONFIG, a2ui: false });
  });

  it('even if settings and passed values are updated the repository settings remain unchanged', async () => {
    const store = await createConfigStore(file);
    const groups = [{ name: 'test', workflows: ['a'] }];
    const updated = await store.update({ workflowGroups: groups });
    groups[0]!.workflows.push('b');
    updated.workflowGroups[0]!.workflows.push('c');
    expect(store.get().workflowGroups).toEqual([
      { name: 'test', workflows: ['a'] },
    ]);
  });

  it('loads sequentially without waiting and stacks on top of prior changes', async () => {
    const store = await createConfigStore(file);
    const first = store.update({ port: 5003 });
    const second = store.update({ language: 'en' });
    await Promise.all([first, second]);
    const expected = { ...DEFAULT_CONFIG, port: 5003, language: 'en' };
    expect(store.get()).toEqual(expected);
    expect(await readSaved()).toEqual(expected);
  });

  it.each<[string, Record<string, unknown>]>([
    ['noninteger port', { port: 4720.5 }],
    ['string port', { port: '4720' }],
    ['port below 1024', { port: 1023 }],
    ['port above 65535', { port: 65536 }],
    ['unsupported language', { language: 'xx' }],
    ['empty theme ID', { theme: ' ' }],
    ['non-string theme ID', { theme: false }],
    ['duplicate workflow order', { workflowOrder: ['a', 'a'] }],
    ['blank workflow order item', { workflowOrder: [' '] }],
    [
      'invalid folder color',
      { workflowGroups: [{ name: 'Tools', workflows: [], color: 1 }] },
    ],
    ['empty group name', { workflowGroups: [{ name: ' ', workflows: [] }] }],
    [
      'duplicate group name',
      {
        workflowGroups: [
          { name: 'Group', workflows: [] },
          { name: 'Group', workflows: [] },
        ],
      },
    ],
    ['missing workflow list', { workflowGroups: [{ name: 'Group' }] }],
    [
      'empty workflow ID',
      { workflowGroups: [{ name: 'Group', workflows: [''] }] },
    ],
    [
      'workflow in two groups',
      {
        workflowGroups: [
          { name: 'Group', workflows: ['w'] },
          { name: 'Second', workflows: ['w'] },
        ],
      },
    ],
    ['non-boolean A2UI setting', { a2ui: 1 }],
    ['concurrency limit below one', { maxConcurrentAgents: 0 }],
    ['noninteger concurrency limit', { maxConcurrentAgents: 1.5 }],
  ])(
    'rejects %s with an English diagnostic and leaves the configuration unchanged',
    async (_, patch) => {
      const store = await createConfigStore(file);
      const error = await store
        .update({ a2ui: false, ...patch } as Partial<AppConfig>)
        .catch((reason: unknown) => reason);
      expect(error).toBeInstanceOf(CoreError);
      expect(error).toBeInstanceOf(Error);
      expect((error as CoreError).message).toMatch(/^[A-Z][^가-힣]*$/);
      expect(store.get()).toEqual(DEFAULT_CONFIG);
      expect(await readdir(dir)).toEqual([]);
    },
  );

  it('returns the boundary value', async () => {
    const store = await createConfigStore(file);
    await store.update({ port: 1024, maxConcurrentAgents: 1 });
    const updated = await store.update({ port: 65535 });
    expect(updated).toMatchObject({ port: 65535, maxConcurrentAgents: 1 });
  });

  it('identifies the incorrect item', async () => {
    const store = await createConfigStore(file);
    await expect(store.update({ port: 1 })).rejects.toMatchObject({
      code: 'INVALID',
      diagnostic: { code: 'CONFIG_PORT', params: { key: 'port' } },
    });
  });

  it('throws if cannot write to file and does not modify settings, next change succeeds', async () => {
    // Creates folders if they don't exist, but cannot create a folder where a file already exists.
    await writeFile(join(dir, 'blocked'), '');
    const blocked = join(dir, 'blocked', 'config.json');
    const store = await createConfigStore(blocked);
    await expect(store.update({ port: 5004 })).rejects.toThrow();
    expect(store.get()).toEqual(DEFAULT_CONFIG);

    await rm(join(dir, 'blocked'));
    expect(await store.update({ port: 5005 })).toEqual({
      ...DEFAULT_CONFIG,
      port: 5005,
    });
  });
});

describe('custom marketplaces', () => {
  const team = {
    name: 'Team',
    url: 'https://example.org/team.git',
  };
  it('keeps repository settings separate from general updates in the same file', async () => {
    const store = await createConfigStore(file);
    await Promise.all([
      store.update({ theme: 'light' }),
      store.markets.save([team]),
      store.update({ port: 5010, pluginMarkets: [] } as Partial<AppConfig>),
    ]);
    expect(store.get()).not.toHaveProperty('pluginMarkets');
    expect(await readSaved()).toMatchObject({
      theme: 'light',
      port: 5010,
      pluginMarkets: [team],
    });
    expect((await createConfigStore(file)).markets.get()).toEqual([team]);
  });
  it('discards invalid and duplicate sources without losing valid entries', async () => {
    const second = { ...team, url: 'https://example.org/extra' };
    await writeFile(
      file,
      JSON.stringify({
        pluginMarkets: [
          team,
          { ...team, url: 'https://token@example.org/' },
          { ...team, url: 'bad' },
          { ...team, url: 'https://EXAMPLE.org/team/' },
          { ...team, id: 'official', url: 'https://another.org/' },
          second,
        ],
      }),
    );
    expect((await createConfigStore(file)).markets.get()).toEqual([
      team,
      second,
    ]);
  });
  it('does not publish changes on disk failure', async () => {
    await writeFile(join(dir, 'blocked'), '');
    const store = await createConfigStore(join(dir, 'blocked', 'config.json'));
    await expect(store.markets.save([team])).rejects.toThrow();
    expect(store.markets.get()).toEqual([]);
  });
});
