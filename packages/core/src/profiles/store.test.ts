import { CoreError } from '../errors.js';
import {
  chmod,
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
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { JsonSchema } from '../json.js';
import { plainSecretBox } from './secret-box.js';
import {
  createProfileStore,
  type ProfileStoreOptions,
  type StoredProfile,
} from './store.js';
import {
  type ProfileInput,
  type ProfileStore,
  type SecretBox,
} from './types.js';

/** Data folder created for each test */
let root: string;
/** `{data folder}/plugins`. Not present before writing. */
let dir: string;

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'yes-chef-profiles-'));
  dir = join(root, 'plugins');
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

/** Path to the plugin profile file */
function fileOf(id: string, plugin = 'telegram'): string {
  return join(dir, plugin, 'profiles', `${id}.json`);
}

/** Name of the file in the `profiles/` directory of the plugin folder */
async function profileFiles(plugin = 'telegram'): Promise<string[]> {
  return (await readdir(join(dir, plugin, 'profiles'))).sort();
}

/** Clock that increments by 1 second each time it is called */
function clock(start = '2026-12-12T00:00:00.000Z'): () => Date {
  let at = Date.parse(start);
  return () => {
    const now = new Date(at);
    at += 1000;
    return now;
  };
}

/** ID that grows like `profile_1`, `profile_2` */
function counter(): () => string {
  let next = 0;
  return () => `profile_${++next}`;
}

/** A container written in base64-like format. Used to verify plaintext is not left in the file */
function base64Box(prefix = 'b64:'): SecretBox {
  return {
    secure: true,
    encrypt: (text) => prefix + Buffer.from(text, 'utf8').toString('base64'),
    decrypt(sealed) {
      if (!sealed.startsWith(prefix)) {
        throw new Error('Not a value written by this secret box.');
      }
      return Buffer.from(sealed.slice(prefix.length), 'base64').toString(
        'utf8',
      );
    },
  };
}

function create(options: Partial<ProfileStoreOptions> = {}): ProfileStore {
  return createProfileStore({
    dir,
    box: plainSecretBox(),
    now: clock(),
    newId: counter(),
    ...options,
  });
}

async function open(
  options: Partial<ProfileStoreOptions> = {},
): Promise<ProfileStore> {
  const store = create(options);
  await store.load();
  return store;
}

/** What is specified in the plugin profile file */
async function readSaved(
  id = 'profile_1',
  plugin = 'telegram',
): Promise<Record<string, unknown> & Pick<StoredProfile, 'name' | 'secrets'>> {
  return JSON.parse(await readFile(fileOf(id, plugin), 'utf8')) as Record<
    string,
    unknown
  > &
    Pick<StoredProfile, 'name' | 'secrets'>;
}

/** Directly writes to the plugin profile file. If not text, writes in JSON format */
async function writeProfile(
  id: string,
  content: unknown,
  plugin = 'telegram',
): Promise<string> {
  const file = fileOf(id, plugin);
  await mkdir(join(dir, plugin, 'profiles'), { recursive: true });
  await writeFile(
    file,
    typeof content === 'string' ? content : JSON.stringify(content),
  );
  return file;
}

/** Returns what was passed. Fails if nothing is passed */
async function caught(promise: Promise<unknown>): Promise<Error> {
  const result = await promise.then(
    () => null,
    (error: unknown) => error,
  );
  if (!(result instanceof Error)) throw new Error('Expected an exception.');
  return result;
}

const SCHEMA: JsonSchema = {
  type: 'object',
  properties: {
    host: { type: 'string' },
    port: { type: 'integer' },
    token: { type: 'string', format: 'password' },
    pin: { type: 'string', format: 'password' },
  },
  required: ['host', 'token'],
  additionalProperties: false,
};

const BOT: ProfileInput = {
  plugin: 'telegram',
  type: 'bot',
  name: 'Work bot',
  values: { host: 'api.telegram.org', port: 443, token: 'tok-1' },
};

/** One plugin profile configuration entry (ID and plugin path) */
const SAVED = {
  type: 'bot',
  name: 'Bot',
  values: {},
  secrets: {},
  createdAt: '2026-12-12T00:00:00.000Z',
  updatedAt: '2026-12-12T00:00:00.000Z',
};

describe('reads the data', () => {
  it('keeps empty list and creates nothing when folder does not exist', async () => {
    const store = await open();
    expect(store.list()).toEqual([]);
    expect(await readdir(root)).toEqual([]);
  });

  it('keeps the same profile when reactivating saved plugin settings', async () => {
    const store = await open();
    await store.create(BOT, SCHEMA);
    await store.create({ ...BOT, name: 'Personal bot' }, SCHEMA);
    const reopened = await open();
    expect(reopened.list()).toEqual(store.list());
    const [first] = store.list();
    expect(reopened.resolve(first!.id)).toEqual(store.resolve(first!.id));
  });

  it('writes ID and plugin name from file path, without id or plugin in file, secrets as obfuscated text', async () => {
    const store = await open({
      box: base64Box(),
      newId: () => 'profile_fixed',
    });
    await store.create(BOT, SCHEMA);
    expect(await readdir(dir)).toEqual(['telegram']);
    expect(await profileFiles()).toEqual(['profile_fixed.json']);
    expect(await readSaved('profile_fixed')).toEqual({
      type: 'bot',
      name: 'Work bot',
      values: { host: 'api.telegram.org', port: 443 },
      secrets: { token: base64Box().encrypt(JSON.stringify('tok-1')) },
      createdAt: '2026-12-12T00:00:00.000Z',
      updatedAt: '2026-12-12T00:00:00.000Z',
    });
    expect(await readFile(fileOf('profile_fixed'), 'utf8')).not.toContain(
      'tok-1',
    );
  });

  it('fills ID from file name, plugin from folder name, omits id and plugin in file', async () => {
    await writeProfile(
      'profile_abc',
      { ...SAVED, id: 'profile_other', plugin: 'telegram' },
      'jira',
    );
    const store = await open();
    expect(store.list()).toEqual([
      {
        id: 'profile_abc',
        plugin: 'jira',
        type: 'bot',
        name: 'Bot',
        values: {},
        secrets: [],
        createdAt: SAVED.createdAt,
        updatedAt: SAVED.updatedAt,
      },
    ]);
    expect(store.get('profile_other')).toBeNull();

    // When updating, it does not re-write the original value from the path
    await store.update('profile_abc', { name: 'New name' }, SCHEMA);
    const saved = await readSaved('profile_abc', 'jira');
    expect(saved).not.toHaveProperty('id');
    expect(saved).not.toHaveProperty('plugin');
  });

  it('returns plugin folders in visual order', async () => {
    await writeProfile(
      'profile_b',
      { ...SAVED, name: 'second', createdAt: '2026-12-12T00:00:02.000Z' },
      'a-plugin',
    );
    await writeProfile(
      'profile_a',
      { ...SAVED, name: 'first', createdAt: '2026-12-12T00:00:01.000Z' },
      'z-plugin',
    );
    await writeProfile(
      'profile_c',
      { ...SAVED, name: 'Third', createdAt: '2026-12-12T00:00:03.000Z' },
      'm-plugin',
    );
    const store = await open();
    expect(store.list().map((info) => info.name)).toEqual([
      'first',
      'second',
      'Third',
    ]);
  });

  it('keeps old structure profiles.json unchanged', async () => {
    const legacy = JSON.stringify({
      version: 1,
      profiles: [{ ...SAVED, id: 'profile_1', plugin: 'telegram' }],
    });
    await writeFile(join(root, 'profiles.json'), legacy);
    const store = await open();
    expect(store.list()).toEqual([]);
    await store.create(BOT, SCHEMA);
    expect(await readFile(join(root, 'profiles.json'), 'utf8')).toBe(legacy);
  });

  it('skips hidden files, temporary files, moved files, and non-.json files', async () => {
    const valid = JSON.stringify(SAVED);
    await writeProfile('profile_1', SAVED);
    const folder = join(dir, 'telegram', 'profiles');
    await writeFile(join(folder, '.profile_2.json'), valid);
    await writeFile(join(folder, 'profile_3.json.123-0.tmp'), valid);
    await writeFile(
      join(folder, 'profile_4.json.broken-2026-12-12T00-00-00-000Z'),
      valid,
    );
    await writeFile(join(folder, 'notes.txt'), valid);
    await writeFile(join(folder, '.json'), valid);
    const log = vi.fn();
    const store = await open({ log });
    expect(store.list().map((info) => info.id)).toEqual(['profile_1']);
    expect(log).not.toHaveBeenCalled();
  });

  it('skips plugin folders without profiles folder', async () => {
    await mkdir(join(dir, 'jira', 'package'), { recursive: true });
    await writeFile(join(dir, 'jira', 'store.json'), '{}');
    await writeFile(join(dir, 'README.md'), '# Plugin');
    const store = await open();
    expect(store.list()).toEqual([]);
  });

  it('moves non-JSON files and logs them. Reads other plugin profiles', async () => {
    const broken = '{ "type": "bot", "secrets": "leak-me';
    await writeProfile('profile_1', broken);
    await writeProfile('profile_2', SAVED);
    const log = vi.fn();
    const store = await open({
      log,
      now: () => new Date('2026-12-12T01:02:03.004Z'),
    });

    expect(store.list().map((info) => info.id)).toEqual(['profile_2']);
    const moved = 'profile_1.json.broken-2026-12-12T01-02-03-004Z';
    expect(await profileFiles()).toEqual([moved, 'profile_2.json']);
    expect(
      await readFile(join(dir, 'telegram', 'profiles', moved), 'utf8'),
    ).toBe(broken);
    expect(log).toHaveBeenCalledTimes(1);
    expect(String(log.mock.calls[0]![0])).toContain(moved);
  });

  it('does not log content of corrupted files', async () => {
    await writeProfile('profile_1', '{"type":"bot","token":"leak-me"');
    const log = vi.fn();
    await open({ log });
    const logged = log.mock.calls
      .flat()
      .map((value: unknown) =>
        value instanceof Error
          ? `${value.message}\n${value.stack ?? ''}\n${String(value.cause)}`
          : String(value),
      )
      .join('\n');
    expect(logged).not.toContain('leak-me');
  });

  it.each<[string, unknown]>([
    ['array', []],
    ['null', null],
    ['text', 'profile'],
    ['missing type', { ...SAVED, type: undefined }],
    ['non-string name', { ...SAVED, name: 1 }],
    ['array values', { ...SAVED, values: [] }],
    ['non-string secret', { ...SAVED, secrets: { token: 1 } }],
    ['missing creation time', { ...SAVED, createdAt: undefined }],
  ])(
    'moves files with different format (%s) and skips them',
    async (_, saved) => {
      await writeProfile('profile_1', JSON.stringify(saved));
      const log = vi.fn();
      const store = await open({ log });
      expect(store.list()).toEqual([]);
      const files = await profileFiles();
      expect(files).toHaveLength(1);
      expect(files[0]).toMatch(/^profile_1\.json\.broken-/);
      expect(log).toHaveBeenCalledTimes(1);
    },
  );

  it('creates a new plugin profile after moving a corrupted file', async () => {
    await writeProfile('profile_9', 'not json');
    const store = await open({ log: () => undefined });
    const { id } = await store.create(BOT, SCHEMA);
    expect(id).toBe('profile_1');
    expect(await profileFiles()).toEqual([
      'profile_1.json',
      expect.stringMatching(/^profile_9\.json\.broken-/),
    ]);
  });

  it.skipIf(process.platform === 'win32' || process.getuid?.() === 0)(
    'skips corrupted files and does not create new profiles with the same ID',
    async () => {
      const file = await writeProfile('profile_1', 'not json');
      const folder = join(dir, 'telegram', 'profiles');
      const log = vi.fn();
      // If a folder cannot be written to, it is not possible to rename the folder
      await chmod(folder, 0o555);
      try {
        const store = await open({ log, newId: () => 'profile_1' });
        expect(store.list()).toEqual([]);
        expect(log).toHaveBeenCalledTimes(1);
        await expect(
          store.create({ ...BOT, plugin: 'jira' }, SCHEMA),
        ).rejects.toThrow('Plugin profile ID already exists');
      } finally {
        await chmod(folder, 0o755);
      }
      expect(await profileFiles()).toEqual(['profile_1.json']);
      expect(await readFile(file, 'utf8')).toBe('not json');
    },
  );

  it('keeps only the first encountered node with matching ID and ignores others', async () => {
    await writeProfile('profile_x', { ...SAVED, name: 'A' }, 'a-plugin');
    await writeProfile('profile_x', { ...SAVED, name: 'B' }, 'b-plugin');
    const log = vi.fn();
    const store = await open({ log, newId: () => 'profile_x' });
    expect(store.list()).toMatchObject([
      { id: 'profile_x', plugin: 'a-plugin', name: 'A' },
    ]);
    expect(log).toHaveBeenCalledWith(
      expect.stringContaining(fileOf('profile_x', 'b-plugin')),
    );
    await expect(
      store.create({ ...BOT, plugin: 'c-plugin' }, SCHEMA),
    ).rejects.toThrow('Plugin profile ID already exists');
    // When deleting, only the previously read entries are removed
    await store.remove('profile_x');
    expect(await readSaved('profile_x', 'b-plugin')).toMatchObject({
      name: 'B',
    });
  });

  it.skipIf(process.platform === 'win32' || process.getuid?.() === 0)(
    'throws if folder cannot be read and prevents toggle',
    async () => {
      await writeProfile('profile_1', SAVED);
      const folder = join(dir, 'telegram', 'profiles');
      await chmod(folder, 0o000);
      try {
        const store = create();
        await expect(store.load()).rejects.toThrow();
        await expect(
          store.create({ ...BOT, plugin: 'jira' }, SCHEMA),
        ).rejects.toThrow();
      } finally {
        await chmod(folder, 0o755);
      }
      expect(await readdir(dir)).toEqual(['telegram']);
    },
  );

  it('does not overwrite existing files before reading', async () => {
    const first = await open();
    const { id } = await first.create(BOT, SCHEMA);
    const before = await readFile(fileOf(id), 'utf8');

    const store = create();
    await expect(store.create(BOT, SCHEMA)).rejects.toThrow();
    await expect(store.update(id, { name: 'x' }, SCHEMA)).rejects.toThrow();
    await expect(store.remove(id)).rejects.toThrow();
    expect(await readFile(fileOf(id), 'utf8')).toBe(before);
    expect(await profileFiles()).toEqual([`${id}.json`]);
  });
});

describe('creates a new node', () => {
  it('uses the provided newId if available, otherwise throws', async () => {
    const store = await open({ newId: () => 'profile_same' });
    expect((await store.create(BOT, SCHEMA)).id).toBe('profile_same');
    await expect(store.create(BOT, SCHEMA)).rejects.toThrow();
    expect(store.list()).toHaveLength(1);
  });

  it.each([
    ['plugin profile ID', { newId: () => '../escape' }, BOT],
    ['plugin profile ID', { newId: () => '..' }, BOT],
    ['plugin ID', {}, { ...BOT, plugin: '..' }],
    ['plugin ID', {}, { ...BOT, plugin: 'a/b' }],
  ])(
    'throws if %s points to a different folder and does not create anything',
    async (_, options: Partial<ProfileStoreOptions>, input: ProfileInput) => {
      const store = await open(options);
      await expect(store.create(input, SCHEMA)).rejects.toThrow(/Invalid/);
      expect(store.list()).toEqual([]);
      expect(await readdir(root)).toEqual([]);
    },
  );

  it("stores nodes in their plugin's dedicated folder, creates if missing", async () => {
    const store = await open();
    await store.create(BOT, SCHEMA);
    await store.create({ ...BOT, plugin: 'jira', type: 'site' }, SCHEMA);
    expect((await readdir(dir)).sort()).toEqual(['jira', 'telegram']);
    expect(await profileFiles('telegram')).toEqual(['profile_1.json']);
    expect(await profileFiles('jira')).toEqual(['profile_2.json']);
    expect(store.get('profile_2')).toMatchObject({
      plugin: 'jira',
      type: 'site',
    });
  });

  it('returns information without the secret property', async () => {
    const store = await open();
    const info = await store.create(
      { ...BOT, values: { ...BOT.values, pin: '0000' } },
      SCHEMA,
    );
    expect(info).toEqual({
      id: 'profile_1',
      plugin: 'telegram',
      type: 'bot',
      name: 'Work bot',
      values: { host: 'api.telegram.org', port: 443 },
      secrets: ['token', 'pin'],
      createdAt: '2026-12-12T00:00:00.000Z',
      updatedAt: '2026-12-12T00:00:00.000Z',
    });
    expect(store.get('profile_1')).toEqual(info);
    expect(store.resolve('profile_1')).toEqual({
      host: 'api.telegram.org',
      port: 443,
      token: 'tok-1',
      pin: '0000',
    });
  });

  it('trims leading and trailing whitespace from the name', async () => {
    const store = await open();
    const info = await store.create({ ...BOT, name: '  Bot \n' }, SCHEMA);
    expect(info.name).toBe('Bot');
  });

  it.each(['', '   ', '\t\n'])(
    'throws CoreError if name is empty (%j) and does not create anything',
    async (name) => {
      const store = await open();
      const error = await caught(store.create({ ...BOT, name }, SCHEMA));
      expect(error).toBeInstanceOf(CoreError);
      expect(error.message).toBe('The plugin profile name is empty.');
      expect(store.list()).toEqual([]);
      expect(await readdir(root)).toEqual([]);
    },
  );

  it('returns a CoreError when value does not match schema', async () => {
    const store = await open();
    const error = await caught(
      store.create(
        { ...BOT, values: { host: 1, port: 'x', token: 'tok' } },
        SCHEMA,
      ),
    );
    expect(error).toBeInstanceOf(CoreError);
    expect((error as CoreError).issues!.map((issue) => issue.message)).toEqual([
      '/host must be string',
      '/port must be integer',
    ]);
    expect(store.list()).toEqual([]);
    expect(await readdir(root)).toEqual([]);
  });

  it.each([null, [], 'values'])(
    'returns a CoreError when value is not an object %j',
    async (values) => {
      const store = await open();
      const error = await caught(
        store.create({ ...BOT, values: values as never }, SCHEMA),
      );
      expect(error).toBeInstanceOf(CoreError);
    },
  );

  it('keeps empty string secrets from being stored', async () => {
    const store = await open();
    const info = await store.create(
      { ...BOT, values: { ...BOT.values, pin: '' } },
      SCHEMA,
    );
    expect(info.secrets).toEqual(['token']);
    expect(store.resolve(info.id)).not.toHaveProperty('pin');
    expect(Object.keys((await readSaved(info.id)).secrets)).toEqual(['token']);
  });

  it('treats empty string for required secret as missing and fails validation', async () => {
    const store = await open();
    const error = await caught(
      store.create({ ...BOT, values: { host: 'h', token: '' } }, SCHEMA),
    );
    expect(error).toBeInstanceOf(CoreError);
    expect((error as CoreError).issues!.map((issue) => issue.message)).toEqual([
      "(root) must have required property 'token'",
    ]);
  });

  it('does not include value in secret field issues', async () => {
    const schema: JsonSchema = {
      type: 'object',
      properties: {
        token: {
          type: 'string',
          format: 'password',
          pattern: '^bot',
          enum: ['bot-a'],
        },
      },
    };
    const store = await open();
    const error = await caught(
      store.create({ ...BOT, values: { token: 'leak-me' } }, schema),
    );
    expect(error).toBeInstanceOf(CoreError);
    const problems = (error as CoreError).issues!.map((issue) => issue.message);
    expect(problems.length).toBeGreaterThan(0);
    for (const problem of problems) expect(problem).toMatch(/^\/token /);
    expect(error.message).not.toContain('leak-me');
    expect(problems.join('\n')).not.toContain('leak-me');
  });

  it('treats secret as text even if not, and serializes it as JSON', async () => {
    const schema: JsonSchema = {
      type: 'object',
      properties: { key: { format: 'password' } },
    };
    const store = await open();
    const values = { key: { id: 7, list: [1, 'a', null], ok: true } };
    const info = await store.create({ ...BOT, values }, schema);
    expect(store.resolve(info.id)).toEqual(values);
  });

  it('keeps storage unchanged even when input and output are modified', async () => {
    const store = await open();
    const values = { host: 'h', token: 't', port: 1 };
    const info = await store.create({ ...BOT, values }, SCHEMA);
    values.host = 'changed';
    info.values.host = 'changed';
    info.secrets.push('pin');
    expect(store.get(info.id)!.values).toEqual({ host: 'h', port: 1 });
    expect(store.get(info.id)!.secrets).toEqual(['token']);
  });

  it('lists nodes in creation order', async () => {
    const store = await open();
    const names = ['가', '나', '다'];
    for (const name of names) await store.create({ ...BOT, name }, SCHEMA);
    expect(store.list().map((info) => info.name)).toEqual(names);
  });

  it.skipIf(process.platform === 'win32')(
    'sets file permissions to 0600 and maintains this on modification',
    async () => {
      const store = await open();
      const { id } = await store.create(BOT, SCHEMA);
      expect((await stat(fileOf(id))).mode & 0o777).toBe(0o600);
      await chmod(fileOf(id), 0o644);
      await store.update(id, { name: 'New name' }, SCHEMA);
      expect((await stat(fileOf(id))).mode & 0o777).toBe(0o600);
    },
  );

  it('does not leave temporary files behind', async () => {
    const store = await open();
    await store.create(BOT, SCHEMA);
    await store.update('profile_1', { name: 'New name' }, SCHEMA);
    expect(await profileFiles()).toEqual(['profile_1.json']);
  });
});

describe('returns the task by ID', () => {
  it('returns null if ID does not exist', async () => {
    const store = await open();
    expect(store.get('profile_none')).toBeNull();
    expect(store.resolve('profile_none')).toBeNull();
  });

  it('keeps the repository unchanged even if the list or value is modified', async () => {
    const store = await open();
    const { id } = await store.create(BOT, SCHEMA);
    store.list()[0]!.values.host = 'x';
    store.get(id)!.secrets.length = 0;
    const resolved = store.resolve(id)!;
    resolved.token = 'x';
    resolved.host = 'x';
    expect(store.get(id)).toMatchObject({
      values: { host: 'api.telegram.org' },
      secrets: ['token'],
    });
    expect(store.resolve(id)).toMatchObject({
      host: 'api.telegram.org',
      token: 'tok-1',
    });
  });

  it('throws an error indicating which plugin profile and property failed to decrypt', async () => {
    const before = await open({ newId: () => 'profile_moved' });
    await before.create({ ...BOT, name: 'Imported bot' }, SCHEMA);

    // Like a file transferred from another computer, the current container cannot be expanded
    const store = await open({ box: base64Box() });
    const error = (() => {
      try {
        store.resolve('profile_moved');
      } catch (thrown) {
        return thrown as Error;
      }
      throw new Error('Expected an exception.');
    })();
    expect(error.message).toContain('profile_moved');
    expect(error.message).toContain('Imported bot');
    expect(error.message).toContain('token');
    expect(error.message).not.toContain('tok-1');
    // The list does not decrypt secrets, so it displays exactly as-is
    expect(store.get('profile_moved')!.secrets).toEqual(['token']);
  });

  it('does not insert the text into the message even if it is not valid JSON', async () => {
    const box: SecretBox = {
      secure: true,
      encrypt: (text) => text,
      decrypt: () => 'leak-me',
    };
    const store = await open({ box });
    await store.create(BOT, SCHEMA);
    expect(() => store.resolve('profile_1')).toThrow(/token/);
    try {
      store.resolve('profile_1');
    } catch (error) {
      expect((error as Error).message).not.toContain('leak-me');
      expect(String((error as Error).cause)).not.toContain('leak-me');
    }
  });
});

describe('updates the task', () => {
  async function seeded(options: Partial<ProfileStoreOptions> = {}) {
    const store = await open(options);
    await store.create(
      { ...BOT, values: { ...BOT.values, pin: '0000' } },
      SCHEMA,
    );
    return store;
  }

  it('returns null and does not save if ID does not exist', async () => {
    const store = await open();
    expect(
      await store.update('profile_none', { name: 'x' }, SCHEMA),
    ).toBeNull();
    expect(await readdir(root)).toEqual([]);
  });

  it('keeps the value unchanged and only updates the last modified timestamp', async () => {
    const store = await seeded();
    const before = store.get('profile_1')!;
    const info = await store.update(
      'profile_1',
      { name: '  New name ' },
      SCHEMA,
    );
    expect(info).toEqual({
      ...before,
      name: 'New name',
      updatedAt: '2026-12-12T00:00:01.000Z',
    });
    expect(store.resolve('profile_1')).toEqual({
      host: 'api.telegram.org',
      port: 443,
      token: 'tok-1',
      pin: '0000',
    });
    expect((await readSaved()).name).toBe('New name');
  });

  it('does not revalidate the value and does not decrypt secrets when only name is changed', async () => {
    await seeded();
    // If the container structure changes, secrets cannot be decrypted, and a new required property has been added
    // to the schema
    const store = await open({ box: base64Box() });
    const schema = { ...SCHEMA, required: ['host', 'token', 'chat'] };
    const info = await store.update('profile_1', { name: 'New name' }, schema);
    expect(info!.name).toBe('New name');
    expect(info!.secrets).toEqual(['token', 'pin']);
  });

  it.each(['', '  '])(
    'throws a CoreError when name is set to empty string (%j)',
    async (name) => {
      const store = await seeded();
      const error = await caught(store.update('profile_1', { name }, SCHEMA));
      expect(error).toBeInstanceOf(CoreError);
      expect(store.get('profile_1')!.name).toBe('Work bot');
    },
  );

  it('returns non-secret properties unchanged', async () => {
    const store = await seeded();
    const info = await store.update(
      'profile_1',
      { values: { host: 'new.host' } },
      SCHEMA,
    );
    expect(info!.values).toEqual({ host: 'new.host' });
    expect(store.resolve('profile_1')).toEqual({
      host: 'new.host',
      token: 'tok-1',
      pin: '0000',
    });
  });

  it('keeps stored value when secret field is omitted or empty string', async () => {
    const store = await seeded();
    await store.update(
      'profile_1',
      { values: { host: 'h', token: '' } },
      SCHEMA,
    );
    expect(store.resolve('profile_1')).toEqual({
      host: 'h',
      token: 'tok-1',
      pin: '0000',
    });
    expect(store.get('profile_1')!.secrets).toEqual(['token', 'pin']);
  });

  it('updates secret field when value exists', async () => {
    const store = await seeded();
    await store.update(
      'profile_1',
      { values: { host: 'h', token: 'tok-2' } },
      SCHEMA,
    );
    expect(store.resolve('profile_1')).toEqual({
      host: 'h',
      token: 'tok-2',
      pin: '0000',
    });
    expect(await readFile(fileOf('profile_1'), 'utf8')).not.toContain('tok-1');
  });

  it('keeps unchanged secret fields as is', async () => {
    const store = await seeded({ box: base64Box() });
    const sealed = (await readSaved()).secrets;
    await store.update('profile_1', { values: { host: 'h' } }, SCHEMA);
    expect((await readSaved()).secrets).toEqual(sealed);
  });

  it('verifies concatenated value from decrypted secret', async () => {
    const store = await seeded();
    const schema = {
      ...SCHEMA,
      properties: {
        ...(SCHEMA.properties as object),
        token: { type: 'string', format: 'password', minLength: 10 },
      },
    };
    const error = await caught(
      store.update('profile_1', { values: { host: 'h' } }, schema),
    );
    expect(error).toBeInstanceOf(CoreError);
    expect((error as CoreError).issues!.map((issue) => issue.message)).toEqual([
      '/token must NOT have fewer than 10 characters',
    ]);
    expect(error.message).not.toContain('tok-1');
  });

  it("throws CoreError if concatenated value doesn't match schema", async () => {
    const store = await seeded();
    const before = await readFile(fileOf('profile_1'), 'utf8');
    const error = await caught(
      store.update(
        'profile_1',
        { name: 'New name', values: { port: 1 } },
        SCHEMA,
      ),
    );
    expect(error).toBeInstanceOf(CoreError);
    expect((error as CoreError).issues!.map((issue) => issue.message)).toEqual([
      "(root) must have required property 'host'",
    ]);
    expect(store.get('profile_1')!.name).toBe('Work bot');
    expect(await readFile(fileOf('profile_1'), 'utf8')).toBe(before);
  });

  it('throws CoreError if cannot decrypt kept secret, can be edited on reinput', async () => {
    await seeded();
    const store = await open({ box: base64Box() });
    const error = await caught(
      store.update('profile_1', { values: { host: 'h' } }, SCHEMA),
    );
    expect(error).toBeInstanceOf(CoreError);
    expect(error).toMatchObject({
      code: 'INVALID',
      diagnostic: { code: 'PROFILE_REENTER_SECRETS' },
      issues: expect.arrayContaining([
        expect.objectContaining({
          code: 'profile-secret-unreadable',
          params: { path: ['token'] },
        }),
      ]),
    });
    expect(error.message).toContain('token');
    expect(error.message).not.toContain('tok-1');

    const info = await store.update(
      'profile_1',
      { values: { host: 'h', token: 'tok-2', pin: '1111' } },
      SCHEMA,
    );
    expect(info!.secrets).toEqual(['token', 'pin']);
    expect(store.resolve('profile_1')).toEqual({
      host: 'h',
      token: 'tok-2',
      pin: '1111',
    });
  });

  it('throws CoreError if value is not an object', async () => {
    const store = await seeded();
    const error = await caught(
      store.update('profile_1', { values: [] as never }, SCHEMA),
    );
    expect(error).toBeInstanceOf(CoreError);
  });

  it('keeps created timestamp and updates modified timestamp', async () => {
    const store = await seeded();
    const info = await store.update(
      'profile_1',
      { values: { host: 'h' } },
      SCHEMA,
    );
    expect(info!.createdAt).toBe('2026-12-12T00:00:00.000Z');
    expect(info!.updatedAt).toBe('2026-12-12T00:00:01.000Z');
  });

  describe('re-splits according to current schema when schema changes', () => {
    const PLAIN: JsonSchema = {
      type: 'object',
      properties: { host: { type: 'string' }, token: { type: 'string' } },
    };
    const SECRET: JsonSchema = {
      type: 'object',
      properties: {
        host: { type: 'string' },
        token: { type: 'string', format: 'password' },
      },
    };

    it('keeps property value secret when property becomes secret even if it was not secret before', async () => {
      const store = await open({ box: base64Box() });
      await store.create(
        { ...BOT, values: { host: 'h', token: 'tok-1' } },
        PLAIN,
      );
      const info = await store.update(
        'profile_1',
        { values: { host: 'h2' } },
        SECRET,
      );
      expect(info!.values).toEqual({ host: 'h2' });
      expect(info!.secrets).toEqual(['token']);
      expect(store.resolve('profile_1')).toEqual({
        host: 'h2',
        token: 'tok-1',
      });
      expect(await readFile(fileOf('profile_1'), 'utf8')).not.toContain(
        'tok-1',
      );
    });

    it('keeps new value secret when property becomes secret and a new value is passed', async () => {
      const store = await open();
      await store.create(
        { ...BOT, values: { host: 'h', token: 'tok-1' } },
        PLAIN,
      );
      await store.update(
        'profile_1',
        { values: { host: 'h', token: 'tok-2' } },
        SECRET,
      );
      expect(store.get('profile_1')!.values).toEqual({ host: 'h' });
      expect(store.resolve('profile_1')).toEqual({ host: 'h', token: 'tok-2' });
    });

    it('keeps passed value non-secret when secret property becomes non-secret', async () => {
      const store = await open();
      await store.create(
        { ...BOT, values: { host: 'h', token: 'tok-1' } },
        SECRET,
      );
      const info = await store.update(
        'profile_1',
        { values: { host: 'h', token: 'tok-2' } },
        PLAIN,
      );
      expect(info!.values).toEqual({ host: 'h', token: 'tok-2' });
      expect(info!.secrets).toEqual([]);
      expect(store.resolve('profile_1')).toEqual({ host: 'h', token: 'tok-2' });
    });

    it('removes property when secret property becomes non-secret and is excluded', async () => {
      const store = await open();
      await store.create(
        { ...BOT, values: { host: 'h', token: 'tok-1' } },
        SECRET,
      );
      const info = await store.update(
        'profile_1',
        { values: { host: 'h' } },
        PLAIN,
      );
      expect(info!.secrets).toEqual([]);
      expect(store.resolve('profile_1')).toEqual({ host: 'h' });
    });

    it('removes secret field from schema when field is removed from schema', async () => {
      const store = await open();
      await store.create(
        { ...BOT, values: { host: 'h', token: 'tok-1' } },
        SECRET,
      );
      const info = await store.update(
        'profile_1',
        { values: { host: 'h' } },
        { type: 'object', properties: { host: { type: 'string' } } },
      );
      expect(info!.secrets).toEqual([]);
      expect(store.resolve('profile_1')).toEqual({ host: 'h' });
    });

    it('does not restructure when only name changes', async () => {
      const store = await open();
      await store.create(
        { ...BOT, values: { host: 'h', token: 'tok-1' } },
        PLAIN,
      );
      const info = await store.update(
        'profile_1',
        { name: 'New name' },
        SECRET,
      );
      expect(info!.values).toEqual({ host: 'h', token: 'tok-1' });
      expect(info!.secrets).toEqual([]);
    });
  });

  it('throws error when cannot write to file and does not update, allows next write', async () => {
    // A folder is created if it doesn't exist, but a folder cannot be created where a file currently resides
    const folder = join(dir, 'telegram', 'profiles');
    const store = await open();
    await store.create(BOT, SCHEMA);
    await rm(folder, { recursive: true });
    await writeFile(folder, '');

    await expect(
      store.update('profile_1', { name: 'New name' }, SCHEMA),
    ).rejects.toThrow();
    await expect(store.create(BOT, SCHEMA)).rejects.toThrow();
    expect(store.get('profile_1')!.name).toBe('Work bot');
    expect(store.list()).toHaveLength(1);

    await rm(folder);
    await store.update('profile_1', { name: 'New name' }, SCHEMA);
    expect((await readSaved()).name).toBe('New name');
  });
});

describe('removes', () => {
  it('removes plugin profile from list and deletes the file', async () => {
    const store = await open();
    await store.create(BOT, SCHEMA);
    await store.create(BOT, SCHEMA);
    await store.remove('profile_1');
    expect(store.get('profile_1')).toBeNull();
    expect(store.resolve('profile_1')).toBeNull();
    expect(store.list().map((info) => info.id)).toEqual(['profile_2']);
    expect(await profileFiles()).toEqual(['profile_2.json']);
    expect((await open()).list().map((info) => info.id)).toEqual(['profile_2']);
  });

  it('skips when ID does not exist and does not create file', async () => {
    const store = await open();
    await store.remove('profile_none');
    expect(await readdir(root)).toEqual([]);
  });
});

describe('triggers concurrently', () => {
  it('keeps file intact when run multiple times without waiting for make or edit', async () => {
    const store = await open();
    const created = await Promise.all(
      Array.from({ length: 10 }, (_, i) =>
        store.create(
          { ...BOT, name: `Bot ${i}`, values: { host: 'h', token: `t${i}` } },
          SCHEMA,
        ),
      ),
    );
    expect(new Set(created.map((info) => info.id)).size).toBe(10);

    const writes: Promise<unknown>[] = [];
    for (let i = 0; i < 10; i++) {
      writes.push(
        store.update('profile_1', { values: { host: `h${i}` } }, SCHEMA),
        store.update('profile_2', { name: `Name ${i}` }, SCHEMA),
        store.create(
          { ...BOT, name: `New bot ${i}`, values: { host: 'h', token: 'x' } },
          SCHEMA,
        ),
      );
    }
    writes.push(store.remove('profile_3'));
    await Promise.all(writes);

    expect(store.get('profile_1')!.values).toEqual({ host: 'h9' });
    expect(store.resolve('profile_1')).toEqual({ host: 'h9', token: 't0' });
    expect(store.get('profile_2')!.name).toBe('Name 9');
    expect(store.get('profile_3')).toBeNull();
    expect(store.list()).toHaveLength(19);

    // Without temporary files, only one file remains per plugin profile
    const files = await profileFiles();
    expect(files).toHaveLength(19);
    expect(files.every((name) => /^profile_\d+\.json$/.test(name))).toBe(true);
    const reopened = await open();
    expect(reopened.list()).toEqual(store.list());
  });

  it('stacks edits on top of previous ones without waiting', async () => {
    const store = await open();
    await store.create(BOT, SCHEMA);
    const first = store.update('profile_1', { name: 'New name' }, SCHEMA);
    const second = store.update(
      'profile_1',
      { values: { host: 'h', token: 'tok-2' } },
      SCHEMA,
    );
    const third = store.update('profile_1', { values: { host: 'h3' } }, SCHEMA);
    await Promise.all([first, second, third]);
    expect(store.get('profile_1')).toMatchObject({
      name: 'New name',
      values: { host: 'h3' },
    });
    expect(store.resolve('profile_1')).toEqual({ host: 'h3', token: 'tok-2' });
  });

  it('continues subsequent writes even if prior write fails', async () => {
    const store = await open();
    await store.create(BOT, SCHEMA);
    const failed = store.update('profile_1', { name: '' }, SCHEMA);
    const next = store.update('profile_1', { name: 'New name' }, SCHEMA);
    await expect(failed).rejects.toBeInstanceOf(CoreError);
    expect((await next)!.name).toBe('New name');
  });
});

it('preserves each read of a corrupted profile file at the same time', async () => {
  for (const body of ['first', 'second']) {
    await writeProfile('p', body);
    await open({ log: vi.fn() });
  }
  const files = await profileFiles();
  expect(files).toHaveLength(2);
  const contents = await Promise.all(
    files.map((file) =>
      readFile(join(dir, 'telegram', 'profiles', file), 'utf8'),
    ),
  );
  expect(contents.sort()).toEqual(['first', 'second']);
});
