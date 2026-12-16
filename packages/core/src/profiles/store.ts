import { byCreation } from '../order.js';
import { writeFileAtomic, assertFolderName, entryNames, archiveBroken, readOptional, jsonFile } from '../files.js';
import { rm } from 'node:fs/promises';
import { join } from 'node:path';
import { isObject, defined, parseJson, type JsonObject, type JsonSchema, type JsonValue } from '../json.js';
import { SerialQueue } from '../serial.js';
import { validateValue } from '../json-schema.js';
import { maskSecretProblems, pointerOf, secretKeys } from './secrets.js';
import { CoreError, diagnostic } from '../errors.js';
import type { ProfileInfo, ProfileStore, SecretBox } from './types.js';

export interface ProfileStoreOptions {
  dir: string;
  box: SecretBox;
  now?: () => Date;
  newId: () => string;
  log?: (message: string, error?: unknown) => void;
}

const PROFILES_DIR = 'profiles';
const EXTENSION = '.json';

export type StoredProfile = Omit<ProfileInfo, 'secrets'> & { secrets: Record<string, string> };
type ProfileFile = Omit<StoredProfile, 'id' | 'plugin'>;

// The filename and parent folder determine the ID and plugin. Previous version's additional fields are not read or
// written again.
function profileFile({ type, name, values, secrets, createdAt, updatedAt }: ProfileFile): ProfileFile {
  return { type, name, values, secrets, createdAt, updatedAt };
}

function isProfileFile(value: Record<string, unknown>): value is ProfileFile {
  const { type, name, values, secrets, createdAt, updatedAt } = value;
  return (
    typeof type === 'string' &&
    typeof name === 'string' &&
    isObject(values) &&
    isObject(secrets) &&
    Object.values(secrets).every((v) => typeof v === 'string') &&
    typeof createdAt === 'string' &&
    typeof updatedAt === 'string'
  );
}

function parseFile(text: string): ProfileFile | string {
  const parsed = parseJson(text);
  // The original JSON parser may contain secrets, so it is not logged.
  if ('error' in parsed) return 'invalid JSON';
  const { value } = parsed;
  if (!isObject(value)) return 'the root is not an object';
  return isProfileFile(value) ? profileFile(value) : 'invalid plugin profile format';
}

function toInfo({ secrets, ...profile }: StoredProfile): ProfileInfo {
  return { ...profile, values: structuredClone(profile.values), secrets: Object.keys(secrets) };
}

function cleanName(name: unknown): string {
  const trimmed = typeof name === 'string' ? name.trim() : '';
  if (trimmed === '')
    throw new CoreError('INVALID', diagnostic('PROFILE_NAME_REQUIRED', 'The plugin profile name is empty.'));
  return trimmed;
}

export function createProfileStore(options: ProfileStoreOptions): ProfileStore {
  const { dir, box, newId } = options;
  const now = options.now ?? (() => new Date());
  const log = options.log ?? console.warn;

  let profiles = new Map<string, StoredProfile>();
  let taken = new Set<string>();
  let blocked: string | null = 'Call load() before accessing plugin profiles.';
  const queue = new SerialQueue();
  const enqueue = <T>(work: () => Promise<T>) => queue.run('profiles', work);

  function assertWritable(): void {
    if (blocked !== null) throw new Error(blocked);
  }

  function fileOf(plugin: string, id: string): string {
    assertFolderName('plugin ID', plugin);
    assertFolderName('plugin profile ID', id);
    return join(dir, plugin, PROFILES_DIR, `${id}${EXTENSION}`);
  }

  // The query result is only updated after successful file saving.
  async function save(profile: StoredProfile) {
    await writeFileAtomic(fileOf(profile.plugin, profile.id), jsonFile(profileFile(profile)), 0o600);
    profiles.set(profile.id, profile);
    return toInfo(profile);
  }

  async function setAside(file: string, id: string, reason: string) {
    try {
      const broken = await archiveBroken(file, now());
      log(`Could not read the plugin profile (${reason}). Moved it to ${broken} and skipped it.`);
    } catch (error) {
      // If a file is rewritten with the same ID, the corrupted file is lost. therefore, the ID is not used until
      // the file is reopened and moved.
      taken.add(id);
      log(`Could not read the plugin profile (${reason}) or move it aside. Skipping ${file}.`, error);
    }
  }

  async function profileFiles(plugin: string): Promise<string[]> {
    const names = await entryNames(join(dir, plugin, PROFILES_DIR));
    // Temporary files (` .tmp`) and moved corrupted files (` .broken-…`) do not end with `.json`.
    return names.filter((name) => name.endsWith(EXTENSION) && name.length > EXTENSION.length);
  }

  function openSecret(profile: StoredProfile, key: string): JsonValue {
    const where = `Secret ${key} in plugin profile "${profile.name}" (${profile.id})`;
    let text: string;
    try {
      text = box.decrypt(profile.secrets[key]!);
    } catch (error) {
      throw new Error(
        `${where} could not be decrypted. If the file came from another computer, re-enter the value in the plugin profile.`,
        { cause: error },
      );
    }
    const parsed = parseJson(text);
    if ('error' in parsed) throw new Error(`${where} is corrupt. Re-enter the value in the plugin profile.`);
    return parsed.value;
  }

  // Regular values are replaced. If a secret is omitted or sent as an empty string, the previous value is verified
  // and the ciphertext is reused.
  function fields(input: unknown, schema: JsonSchema, current?: StoredProfile) {
    if (!isObject(input))
      throw new CoreError('INVALID', diagnostic('PROFILE_VALUES_TYPE', 'Plugin profile values must be an object.'));
    // The schema field name is an arbitrary string. It does not call the prototype setter for preserved secrets.
    const merged: JsonObject = Object.assign(Object.create(null), defined(input));
    const keys = secretKeys(schema);
    const sealed = new Map<string, string>();
    const unreadable: string[] = [];
    for (const key of keys) {
      if (merged[key] === '') delete merged[key];
      if (!current || Object.hasOwn(merged, key)) continue;
      if (Object.hasOwn(current.secrets, key)) {
        try {
          merged[key] = openSecret(current, key);
          sealed.set(key, current.secrets[key]!);
        } catch {
          unreadable.push(key);
        }
      } else if (Object.hasOwn(current.values, key)) {
        merged[key] = current.values[key]!;
      }
    }
    if (current && unreadable.length)
      throw new CoreError(
        'INVALID',
        diagnostic(
          'PROFILE_REENTER_SECRETS',
          `Could not decrypt and retain the following secrets in plugin profile "${current.name}" (${current.id}). Re-enter their values: ${unreadable.join(', ')}`,
          { name: current.name, id: current.id, keys: unreadable },
        ),
        unreadable.map((key) =>
          diagnostic('profile-secret-unreadable', `${pointerOf(key)} could not decrypt the stored secret`, {
            path: [key],
          }),
        ),
      );
    const problems = maskSecretProblems(validateValue(schema, merged), keys);
    if (problems.length)
      throw new CoreError('INVALID', diagnostic('PROFILE_INVALID', 'Invalid plugin profile values.'), problems);

    for (const key of keys) {
      if (!Object.hasOwn(merged, key)) continue;
      if (!sealed.has(key)) sealed.set(key, box.encrypt(JSON.stringify(merged[key])));
      delete merged[key];
    }
    return { values: structuredClone(merged), secrets: Object.fromEntries(sealed) };
  }

  return {
    load() {
      return enqueue(async () => {
        profiles = new Map();
        taken = new Set();
        blocked = `Cannot update plugin profiles because the profile directory is unreadable: ${dir}`;
        const loaded: StoredProfile[] = [];
        const ids = new Set<string>();
        // Plugin folders are read in name order. When plugin profile IDs overlap, only the first one read is used.
        for (const plugin of await entryNames(dir)) {
          for (const name of await profileFiles(plugin)) {
            const id = name.slice(0, -EXTENSION.length);
            const file = join(dir, plugin, PROFILES_DIR, name);
            const text = await readOptional(file, 'ENOTDIR', 'EISDIR');
            if (text === undefined) continue;
            if (ids.has(id)) {
              taken.add(id);
              log(`Skipping duplicate plugin profile ID in ${file}.`);
              continue;
            }
            ids.add(id);
            const parsed = parseFile(text);
            if (typeof parsed === 'string') await setAside(file, id, parsed);
            else loaded.push({ id, plugin, ...parsed });
          }
        }
        // The order in which folders are read is not chronological. thus, they are sorted by creation time.
        loaded.sort(byCreation);
        profiles = new Map(loaded.map((profile) => [profile.id, profile]));
        blocked = null;
      });
    },

    list() {
      return Array.from(profiles.values(), toInfo);
    },

    get(id) {
      const profile = profiles.get(id);
      return profile ? toInfo(profile) : null;
    },

    resolve(id) {
      const profile = profiles.get(id);
      if (!profile) return null;
      const secrets = Object.entries(profile.secrets).map(([key]) => [key, openSecret(profile, key)] as const);
      return { ...structuredClone(profile.values), ...Object.fromEntries(secrets) };
    },

    create(input, schema) {
      return enqueue(async () => {
        assertWritable();
        const name = cleanName(input.name);
        const data = fields(input.values, schema);
        const id = newId();
        if (profiles.has(id) || taken.has(id)) throw new Error(`Plugin profile ID already exists: ${id}`);
        const at = now().toISOString();
        return save({ id, plugin: input.plugin, type: input.type, name, ...data, createdAt: at, updatedAt: at });
      });
    },
    update(id, patch, schema) {
      return enqueue(async () => {
        assertWritable();
        const current = profiles.get(id);
        if (!current) return null;
        const name = patch.name === undefined ? current.name : cleanName(patch.name);
        // When only the name is changed, the value is left untouched. No validation, secret decryption, or other
        // operations are performed.
        const changed = patch.values === undefined ? {} : fields(patch.values, schema, current);
        return save({ ...current, name, ...changed, updatedAt: now().toISOString() });
      });
    },
    remove(id) {
      return enqueue(async () => {
        assertWritable();
        const current = profiles.get(id);
        if (!current) return;
        await rm(fileOf(current.plugin, id), { force: true });
        profiles.delete(id);
      });
    },
  };
}
