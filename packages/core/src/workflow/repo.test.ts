import {
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rm,
  symlink,
  utimes,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createWorkflowRepo } from './repo.js';
import type { WorkflowDefinition } from '@yes-chef/workflow';

/** data folder */
let root: string;
/** {data folder}/workflows */
let dir: string;

beforeEach(async () => {
  root = await mkdtemp(path.join(tmpdir(), 'yes-chef-workflows-'));
  dir = path.join(root, 'workflows');
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

const definition = (name = 'Review'): WorkflowDefinition => ({
  version: 1,
  ui: { icon: { name: 'workflow', color: 'grey' } },
  name,
  triggers: [{ id: 't1', on: 'manual' }],
  start: 'n1',
  nodes: [
    {
      id: 'n1',
      type: 'agent',
      name: 'Review',
      agent: 'claude',
      model: 'sonnet',
      prompt: '…',
    },
  ],
  edges: [],
});

const file = (id: string) => path.join(dir, id, 'workflow.json');

/**
 * Writes directly to {dir}/{id}/workflow.json without going through a repository. If a string is passed, it
 * writes the string as-is.
 */
async function seed(id: string, content: unknown): Promise<void> {
  await mkdir(path.join(dir, id), { recursive: true });
  await writeFile(
    file(id),
    typeof content === 'string' ? content : JSON.stringify(content),
  );
}

describe('createWorkflowRepo: list', () => {
  it('supplies the old visual defaults only on read, preserving the raw file and start position', async () => {
    const repo = createWorkflowRepo(dir);
    const start = { x: 30, y: 50 };
    const legacy = { ...definition(), ui: { start } };
    await seed('old', legacy);
    await seed('plain', { ...definition(), ui: undefined });
    await seed('custom', {
      ...definition(),
      ui: { icon: { name: 'other', color: 'green' } },
    });
    expect((await repo.get('plain'))?.definition).toEqual(definition());
    expect((await repo.get('old'))?.definition?.ui).toEqual({
      ...definition().ui,
      start,
    });
    expect((await repo.get('custom'))?.definition?.ui.icon).toEqual({
      name: 'workflow',
      color: 'green',
    });
    expect(await repo.getSource('old')).toBe(JSON.stringify(legacy));
  });

  it('keeps extra trigger fields available for repair without rewriting the file or accepting invalid types', async () => {
    const original = {
      ...definition(),
      triggers: [
        { id: 'schedule', on: 'cron', cron: '0 9 * * *', paused: true },
        { id: 'pick', on: 'manual', from: { values: ['A'] } },
      ],
    };
    await seed('old', original);
    const repo = createWorkflowRepo(dir);
    expect((await repo.get('old'))?.definition).toEqual(original);
    expect(await readFile(file('old'), 'utf8')).toBe(JSON.stringify(original));
    await seed('wrong', {
      ...original,
      triggers: [{ id: 'broken', on: 'cron', cron: false, paused: true }],
    });
    await seed('unknown', { ...original, unknown: true });
    await seed('nested', {
      ...original,
      triggers: [
        { id: 'pick', on: 'list', from: { values: ['A'], extra: true } },
      ],
    });
    for (const id of ['wrong', 'unknown', 'nested'])
      expect((await repo.get(id))?.definition).toBeNull();
  });

  it('keeps empty list when folder does not exist', async () => {
    expect(await createWorkflowRepo(dir).list()).toEqual([]);
  });

  it('returns folders with workflow.json in ID order', async () => {
    await seed('b', definition('B'));
    await seed('a', definition('A'));
    await mkdir(path.join(dir, 'empty'));
    await writeFile(path.join(dir, 'notes'), 'Memo');

    expect(await createWorkflowRepo(dir).list()).toEqual([
      { id: 'a', definition: definition('A') },
      { id: 'b', definition: definition('B') },
    ]);
  });

  it('skips folder with invalid name for ID usage', async () => {
    await seed('a', definition());
    await seed('my flow', definition());
    await seed('.hidden', definition());

    const ids = (await createWorkflowRepo(dir).list()).map(({ id }) => id);

    expect(ids).toEqual(['a']);
  });

  it('returns without error and without definition when file is not JSON', async () => {
    await seed('broken', '{ "version": 1,');
    await seed('ok', definition());

    expect(await createWorkflowRepo(dir).list()).toEqual([
      {
        id: 'broken',
        definition: null,
        error: expect.stringContaining('JSON'),
        file: path.join(dir, 'broken', 'workflow.json'),
      },
      { id: 'ok', definition: definition() },
    ]);
  });

  it('returns error due to format issue when file is malformed', async () => {
    await seed('old', { ...definition(), version: 2 });

    expect(await createWorkflowRepo(dir).list()).toEqual([
      {
        id: 'old',
        definition: null,
        error: expect.stringContaining('version: Only 1 is allowed.'),
        file: path.join(dir, 'old', 'workflow.json'),
      },
    ]);
  });
});

describe('createWorkflowRepo: get', () => {
  it('returns definition read from file', async () => {
    await seed('review', definition());

    expect(await createWorkflowRepo(dir).get('review')).toEqual({
      id: 'review',
      definition: definition(),
    });
  });

  it('keeps null when folder does not exist', async () => {
    expect(await createWorkflowRepo(dir).get('review')).toBeNull();
  });

  it('keeps null when folder exists but workflow.json is missing', async () => {
    await mkdir(path.join(dir, 'review'), { recursive: true });

    expect(await createWorkflowRepo(dir).get('review')).toBeNull();
  });

  it('keeps null when value is invalid for ID usage', async () => {
    await seed('review', definition());

    // If not blocked, reads from {dir}/../workflows/review, which means reading the file above.
    expect(await createWorkflowRepo(dir).get('../workflows/review')).toBeNull();
  });

  it('reads file each time', async () => {
    const repo = createWorkflowRepo(dir);
    await seed('review', definition('Initial'));
    expect((await repo.get('review'))?.definition?.name).toBe('Initial');

    await seed('review', definition('After editing'));

    expect((await repo.get('review'))?.definition?.name).toBe('After editing');
  });

  it('ignores BOM at file start', async () => {
    await seed('review', `\uFEFF${JSON.stringify(definition())}`);

    expect(await createWorkflowRepo(dir).get('review')).toEqual({
      id: 'review',
      definition: definition(),
    });
  });

  it('returns undefined with error if not JSON', async () => {
    await seed('review', '');

    expect(await createWorkflowRepo(dir).get('review')).toEqual({
      id: 'review',
      definition: null,
      error: expect.any(String),
      file: path.join(dir, 'review', 'workflow.json'),
    });
  });
});

describe('createWorkflowRepo: getSource', () => {
  it('returns the exact file text only on an explicit read, without parsing or rewriting it', async () => {
    const source = '\uFEFF{\n "version":1,  \n';
    await seed('broken', source);
    await seed('empty', '');
    const repo = createWorkflowRepo(dir);
    expect(await repo.getSource('broken')).toBe(source);
    expect(await repo.getSource('empty')).toBe('');
    expect(await repo.get('broken')).not.toHaveProperty('source');
    expect(await readFile(file('broken'), 'utf8')).toBe(source);
    expect(await repo.getSource('unknown')).toBeNull();
    expect(await repo.getSource('../workflows/broken')).toBeNull();
  });

  it('does not return unvalidated content from symlinked files or folders', async () => {
    await seed('real', 'content');
    await mkdir(path.dirname(file('linked')));
    await symlink(file('real'), file('linked'), 'file');
    await symlink(
      path.dirname(file('real')),
      path.dirname(file('alias')),
      'junction',
    );
    const repo = createWorkflowRepo(dir);
    expect(await repo.getSource('linked')).toBeNull();
    expect(await repo.getSource('alias')).toBeNull();
  });
});

describe('createWorkflowRepo: save', () => {
  it('identifies a revision by the definition file across restarts and ignores activity in shared files', async () => {
    const repo = createWorkflowRepo(dir);
    await repo.save('review', definition());
    const saved = new Date('2026-01-01T00:00:00Z');
    await utimes(file('review'), saved, saved);
    const before = await repo.revision('review');
    await writeFile(path.join(dir, 'review', 'shared', 'note'), 'One');
    expect(await createWorkflowRepo(dir).revision('review')).toBe(before);
    await repo.save('review', definition('Edited'));
    expect(await repo.revision('review')).not.toBe(before);
    await expect(repo.revision('../review')).rejects.toThrow(/Workflow ID/);
  });

  it('creates folder and writes with two spaces and line ending', async () => {
    await createWorkflowRepo(dir).save('review', definition());

    expect(await readFile(file('review'), 'utf8')).toBe(
      `${JSON.stringify(definition(), null, 2)}\n`,
    );
  });

  it('keeps shared file intact even if definition is replaced', async () => {
    const repo = createWorkflowRepo(dir);
    await repo.save('review', definition('Initial'));
    const shared = path.join(dir, 'review', 'shared', 'guide.md');
    await writeFile(shared, 'Guide');

    await repo.save('review', definition('After editing'));

    expect(await repo.get('review')).toEqual({
      id: 'review',
      definition: definition('After editing'),
    });
    expect((await readdir(path.join(dir, 'review'))).sort()).toEqual([
      'shared',
      'workflow.json',
    ]);
    expect(await readFile(shared, 'utf8')).toBe('Guide');
  });

  it('reads and uses UI information as is', async () => {
    const repo = createWorkflowRepo(dir);
    const placed: WorkflowDefinition = {
      ...definition(),
      taskMode: 'batch',
      triggers: [{ id: 'a', on: 'manual', ui: { x: -720, y: 0 } }],
      nodes: [
        {
          id: 'n1',
          type: 'agent',
          name: 'Review',
          agent: 'claude',
          model: 'sonnet',
          prompt: '…',
          ui: { x: 0, y: 0 },
        },
      ],
      ui: {
        icon: { name: 'workflow', color: 'grey' },
        start: { x: -360, y: 0 },
      },
    };

    await repo.save('review', placed);

    expect(await repo.get('review')).toEqual({
      id: 'review',
      definition: placed,
    });
  });

  it('rejects an invalid ID without writing anything', async () => {
    const repo = createWorkflowRepo(dir);

    for (const id of ['', '..', '../evil', 'a b', 'a/b']) {
      await expect(repo.save(id, definition())).rejects.toThrow(/Workflow ID/);
    }
    expect(await readdir(root)).toEqual([]);
  });
});

describe('createWorkflowRepo: remove', () => {
  it('removes workflow folder completely', async () => {
    await seed('review', definition());
    await writeFile(path.join(dir, 'review', 'notes.md'), 'Memo');
    await seed('other', definition());

    await createWorkflowRepo(dir).remove('review');

    expect(await readdir(dir)).toEqual(['other']);
  });

  it('ends successfully if already absent', async () => {
    await expect(
      createWorkflowRepo(dir).remove('review'),
    ).resolves.toBeUndefined();
  });

  it('rejects an invalid ID without deleting anything', async () => {
    await seed('review', definition());

    await expect(createWorkflowRepo(dir).remove('..')).rejects.toThrow(
      /Workflow ID/,
    );
    expect(await readdir(dir)).toEqual(['review']);
  });
});
