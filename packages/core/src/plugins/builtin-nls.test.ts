/**
 * Check that built-in plugin titles, descriptions, and other UI strings use `%key%` placeholders. The English and
 * Korean catalogs must define the same keys with no unused entries. The resolved plugin list must contain no
 * placeholders or Korean text in English mode.
 */
import { readdirSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { LANGUAGES, type Language } from '../languages.js';
import {
  createTestEngine,
  type TestEngine,
} from '../test-support/test-engine.js';
import type { JsonSchema } from '../json.js';
import { translateSchema } from './nls.js';
import { createPluginRepo, defaultBuiltinDir, readNls } from './repo.js';
import type { LoadedPlugin, PluginRepo } from './types.js';

const KEY = /^%([\w.-]+)%$/;
const LEFTOVER = /%[\w.-]+%/;
const HANGUL = /[\u1100-\u11FF\u3130-\u318F\uAC00-\uD7AF]/;

const builtinIds = readdirSync(defaultBuiltinDir(), { withFileTypes: true })
  .filter((entry) => entry.isDirectory() && !entry.name.startsWith('.'))
  .map((entry) => entry.name)
  .sort();

let root: string;
let repo: PluginRepo;

beforeAll(async () => {
  root = await mkdtemp(path.join(tmpdir(), 'yes-chef-builtin-nls-'));
  repo = createPluginRepo({
    builtinDir: defaultBuiltinDir(),
    userDir: path.join(root, 'plugins'),
    log: () => {},
  });
  await repo.load();
});

afterAll(async () => {
  await rm(root, { recursive: true, force: true });
});

function loaded(id: string): LoadedPlugin {
  const plugin = repo.get(id);
  if (plugin === null) throw new Error(`Plugin ${id} not found`);
  if (plugin.error !== undefined) throw new Error(plugin.error);
  return plugin;
}

/** Collect all text segments to be replaced before sending to the UI. */
function displayTexts(plugin: LoadedPlugin): string[] {
  const texts: string[] = [];
  const add = (text: string | undefined) => {
    if (text !== undefined) texts.push(text);
  };
  const addSchema = (schema: JsonSchema | undefined) => {
    if (schema === undefined) return;
    translateSchema(schema, (text) => {
      texts.push(text);
      return text;
    });
  };
  add(plugin.name);
  add(plugin.description);
  for (const def of Object.values(plugin.profiles)) {
    for (const detail of Object.values(def.details ?? {})) {
      add(detail.text);
      if (detail.kind === 'button') {
        add(detail.success);
        add(detail.failure);
      }
    }
    add(def.name);
    add(def.description);
    addSchema(def.schema);
  }
  for (const def of Object.values(plugin.nodes)) {
    add(def.name);
    add(def.description);
    addSchema(def.input);
    addSchema(def.output);
  }
  for (const def of Object.values(plugin.sources)) {
    add(def.name);
    add(def.description);
    addSchema(def.params);
    addSchema(def.output);
  }
  return texts;
}

const sorted = (keys: Iterable<string>) => [...keys].sort();

it('finds built-in plugin', () => {
  expect(builtinIds).toEqual(['chef-core']);
});

describe.each(builtinIds)('finds built-in plugin %s message', (id) => {
  let engines: TestEngine[] = [];

  afterAll(async () => {
    await Promise.all(engines.map((engine) => engine.cleanup()));
    engines = [];
  });

  /**
   * The workflow engine, which passes through the original definitions, returns the list in the user's preferred
   * language.
   */
  async function listed(language: Language) {
    const plugin = loaded(id);
    const engine = await createTestEngine({
      plugins: [
        {
          id: plugin.id,
          builtin: true,
          name: plugin.name,
          ...(plugin.description !== undefined && {
            description: plugin.description,
          }),
          ...(plugin.nls !== undefined && { nls: plugin.nls }),
          profiles: plugin.profiles,
          nodes: plugin.nodes,
          sources: plugin.sources,
        },
      ],
      config: { language },
    });
    engines.push(engine);
    return engine.engine.listPlugins();
  }

  it('displays all text using %key%', () => {
    const plain = displayTexts(loaded(id)).filter((text) => !KEY.test(text));

    expect(plain).toEqual([]);
  });

  it('has package.nls.json and package.nls.ko.json with correct format', async () => {
    const { nls, error } = await readNls(path.join(defaultBuiltinDir(), id));

    expect(error).toBeUndefined();
    expect(nls.base).toBeDefined();
    expect(nls.ko).toBeDefined();
  });

  it('has keys present in both files, keys match, and no missing keys', () => {
    const plugin = loaded(id);
    const used = new Set(
      displayTexts(plugin).map((text) => KEY.exec(text)?.[1] ?? text),
    );
    const base = sorted(plugin.nls?.base?.keys() ?? []);
    const ko = sorted(plugin.nls?.ko?.keys() ?? []);

    expect(ko).toEqual(base);
    expect(base).toEqual(sorted(used));
  });

  it('messages are not empty and English messages do not contain Korean', () => {
    const plugin = loaded(id);
    const base = [...(plugin.nls?.base ?? [])];
    const ko = [...(plugin.nls?.ko ?? [])];

    expect(base.filter(([, text]) => text.trim() === '')).toEqual([]);
    expect(ko.filter(([, text]) => text.trim() === '')).toEqual([]);
    expect(base.filter(([, text]) => HANGUL.test(text))).toEqual([]);
  });

  it.each(LANGUAGES)(
    'no leftover keys from list sent as %s',
    async (language) => {
      const [info] = await listed(language);

      expect(info?.error).toBeUndefined();
      expect(JSON.stringify(info)).not.toMatch(LEFTOVER);
    },
  );

  it('English list contains no Korean', async () => {
    const [info] = await listed('en');

    expect(JSON.stringify(info)).not.toMatch(HANGUL);
  });
});
