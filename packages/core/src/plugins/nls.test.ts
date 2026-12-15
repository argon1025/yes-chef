import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { LANGUAGES } from '../languages.js';
import { nlsFile, parseNls, translateSchema, translator } from './nls.js';
import { readNls } from './repo.js';
import type { PluginNls } from './types.js';

/** Phrases of the text to be read */
function messagesOf(json: unknown, file = 'package.nls.json') {
  const result = parseNls(JSON.stringify(json), file);
  if ('error' in result) throw new Error(result.error);
  return Object.fromEntries(result.messages);
}

function errorOf(content: string, file = 'package.nls.ko.json'): string {
  const result = parseNls(content, file);
  if (!('error' in result))
    throw new Error('Unexpectedly accepted the language file');
  return result.error;
}

const nlsOf = (fields: Record<string, Record<string, string>>): PluginNls =>
  Object.fromEntries(
    Object.entries(fields).map(([slot, messages]) => [
      slot,
      new Map(Object.entries(messages)),
    ]),
  );

describe('nlsFile', () => {
  it('keeps default file if no language, language-specific file if language present', () => {
    expect(nlsFile()).toBe('package.nls.json');
    for (const lang of LANGUAGES)
      expect(nlsFile(lang)).toBe(`package.nls.${lang}.json`);
  });
});

describe('parseNls', () => {
  it('reads the text value as text', () => {
    expect(
      messagesOf({ 'plugin.name': 'Telegram', 'node.ask.name': '' }),
    ).toEqual({ 'plugin.name': 'Telegram', 'node.ask.name': '' });
  });

  it('reads message from { message, comment } object (VS Code format)', () => {
    expect(
      messagesOf({
        'plugin.name': { message: 'Telegram', comment: 'Product name' },
        'node.ask.name': { message: 'Ask', comment: ['Button', 'Short'] },
        'node.send.name': { message: 'Send' },
      }),
    ).toEqual({
      'plugin.name': 'Telegram',
      'node.ask.name': 'Ask',
      'node.send.name': 'Send',
    });
  });

  it('reads BOM added by Windows editor', () => {
    const result = parseNls('\uFEFF{"a":"A"}', 'package.nls.json');

    expect('messages' in result && result.messages.get('a')).toBe('A');
  });

  it("reads the key as any other key even if it's __proto__", () => {
    const result = parseNls('{"__proto__":"P","a":"A"}', 'package.nls.json');
    if ('error' in result) throw new Error(result.error);

    expect(result.messages.get('__proto__')).toBe('P');
    expect(result.messages.get('a')).toBe('A');
  });

  it('reports invalid JSON in the same format as package.json errors', () => {
    expect(errorOf('{ "a": ')).toMatch(
      /^Invalid JSON in package\.nls\.ko\.json: /,
    );
  });

  it.each([
    ['array', '["a"]'],
    ['text', '"a"'],
    ['null', 'null'],
  ])('if top is %s returns reason', (_, content) => {
    expect(errorOf(content)).toBe(
      'The root of package.nls.ko.json must be an object.',
    );
  });

  it('if value is not text or { message: text } returns all wrong keys', () => {
    const content = JSON.stringify({
      ok: 'OK',
      number: 3,
      empty: null,
      list: ['a'],
      nested: { message: 3 },
      comment: { comment: 'Description only' },
      also: { message: 'fine', comment: 1 },
    });

    expect(errorOf(content)).toBe(
      'Values in package.nls.ko.json must be strings or { "message": string } objects: "number", "empty", "list", "nested", "comment"',
    );
  });
});

describe('readNls', () => {
  let dir: string;

  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), 'yes-chef-nls-'));
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  async function write(files: Record<string, string>): Promise<void> {
    for (const [name, content] of Object.entries(files)) {
      await writeFile(path.join(dir, name), content);
    }
  }

  const plain = (nls: PluginNls) =>
    Object.fromEntries(
      Object.entries(nls).map(([slot, messages]) => [
        slot,
        Object.fromEntries(messages as Map<string, string>),
      ]),
    );

  it('if file does not exist returns empty string without error', async () => {
    expect(await readNls(dir)).toEqual({ nls: {} });
  });

  it('if folder does not exist does not error', async () => {
    expect(await readNls(path.join(dir, 'missing'))).toEqual({ nls: {} });
  });

  it('reads base file and language-specific files ignores files for unsupported languages', async () => {
    await write({
      'package.nls.json': '{"a":"A"}',
      'package.nls.ko.json': '{"a":{"message":"가"}}',
      'package.nls.en.json': '{"b":"B"}',
      'package.nls.xx.json': '{ broken file',
    });

    const read = await readNls(dir);

    expect(read.error).toBeUndefined();
    expect(plain(read.nls)).toEqual({
      base: { a: 'A' },
      ko: { a: '가' },
      en: { b: 'B' },
    });
  });

  it.each(LANGUAGES)(
    'if key not in %s file looks up in base strings',
    async (lang) => {
      await write({
        'package.nls.json': '{"title":"Title","help":"Help"}',
        [nlsFile(lang)]: JSON.stringify({ title: lang }),
      });
      const { nls, error } = await readNls(dir);
      expect(error).toBeUndefined();
      const text = translator(nls, lang);
      expect(text('%title%')).toBe(lang);
      expect(text('%help%')).toBe('Help');
    },
  );

  it('reads if only one file exists', async () => {
    await write({ 'package.nls.ko.json': '{"a":"가"}' });

    expect(plain((await readNls(dir)).nls)).toEqual({ ko: { a: '가' } });
  });

  it('if invalid file exists returns all reasons and stores strings from read files', async () => {
    await write({
      'package.nls.json': '{"a":"A"}',
      'package.nls.ko.json': '{ "a": ',
      'package.nls.en.json': '{"a":1}',
    });

    const read = await readNls(dir);

    expect(read.error).toMatch(
      /^Invalid JSON in package\.nls\.ko\.json: .+ Values in package\.nls\.en\.json must be strings or \{ "message": string \} objects: "a"$/,
    );
    expect(plain(read.nls)).toEqual({ base: { a: 'A' } });
  });

  it('if cannot read file returns reason', async () => {
    await mkdir(path.join(dir, 'package.nls.json'));

    expect((await readNls(dir)).error).toMatch(
      /^Could not read package\.nls\.json: /,
    );
  });
});

describe('translator', () => {
  const nls = nlsOf({
    base: { name: 'Telegram', 'node.ask.name': 'Ask', only: 'Base only' },
    ko: { name: 'Telegram', 'node.ask.name': 'Ask' },
    en: { name: 'Telegram (en)' },
  });

  it('looks up in configured language file', () => {
    expect(translator(nls, 'ko')('%name%')).toBe('Telegram');
    expect(translator(nls, 'en')('%name%')).toBe('Telegram (en)');
  });

  it('returns the default file if the language file is not found', () => {
    expect(translator(nls, 'en')('%node.ask.name%')).toBe('Ask');
    expect(translator(nls, 'ko')('%only%')).toBe('Base only');
  });

  it('returns the text from the empty string in the language file', () => {
    const empty = nlsOf({ base: { a: 'A' }, ko: { a: '' } });

    expect(translator(empty, 'ko')('%a%')).toBe('');
  });

  it('keeps %key% unchanged if neither file is found', () => {
    expect(translator(nls, 'ko')('%missing%')).toBe('%missing%');
    expect(translator(undefined, 'ko')('%name%')).toBe('%name%');
    expect(translator({}, 'en')('%name%')).toBe('%name%');
  });

  it('treats a key inherited from an object as a non-existent key', () => {
    expect(translator(nls, 'ko')('%constructor%')).toBe('%constructor%');
    expect(translator(nls, 'ko')('%toString%')).toBe('%toString%');
  });

  it.each([
    ['partial match', 'a %name% c'],
    ['leading text', 'x%name%'],
    ['trailing text', '%name%x'],
    ['key with spaces', '%na me%'],
    ['empty key', '%%'],
    ['single %', '%name'],
    ['plain text', 'Name'],
  ])('keeps %s unchanged', (_, text) => {
    expect(translator(nls, 'ko')(text)).toBe(text);
  });

  it('allows letters, numbers, _, ., - in keys', () => {
    const keys = nlsOf({ ko: { 'node.send-message.input_1.title': 'Body' } });

    expect(translator(keys, 'ko')('%node.send-message.input_1.title%')).toBe(
      'Body',
    );
  });
});

describe('translateSchema', () => {
  const nls = nlsOf({
    base: { t: 'Title', d: 'Description', a: 'A', b: 'B' },
    ko: { t: 'Title', d: 'Description', a: '가', b: '나' },
  });
  const ko = translator(nls, 'ko');

  it('updates the title and description in the schema location', () => {
    expect(
      translateSchema({ type: 'object', title: '%t%', description: '%d%' }, ko),
    ).toEqual({ type: 'object', title: 'Title', description: 'Description' });
  });

  it('descends into nested schemas', () => {
    const schema = {
      type: 'object',
      properties: {
        list: {
          type: 'array',
          items: { type: 'string', title: '%a%' },
          contains: { title: '%b%' },
        },
        tuple: {
          type: 'array',
          prefixItems: [{ title: '%a%' }, { title: '%b%' }],
          items: [{ description: '%d%' }],
          additionalItems: { title: '%t%' },
        },
        choice: {
          oneOf: [{ title: '%a%' }, { title: '%b%' }],
          anyOf: [{ title: '%a%' }],
          allOf: [{ description: '%d%' }],
          not: { title: '%t%' },
        },
        branch: {
          if: { title: '%a%' },
          then: { title: '%b%' },
          else: { title: '%t%' },
        },
        nested: { $ref: '#/$defs/inner' },
      },
      patternProperties: { '^x-': { title: '%a%' } },
      additionalProperties: { description: '%d%' },
      propertyNames: { title: '%t%' },
      unevaluatedProperties: { title: '%a%' },
      dependentSchemas: { list: { title: '%b%' } },
      dependencies: { tuple: ['list'], choice: { title: '%a%' } },
      $defs: { inner: { type: 'object', title: '%t%' } },
      definitions: { old: { description: '%d%' } },
    };

    expect(translateSchema(schema, ko)).toEqual({
      type: 'object',
      properties: {
        list: {
          type: 'array',
          items: { type: 'string', title: '가' },
          contains: { title: '나' },
        },
        tuple: {
          type: 'array',
          prefixItems: [{ title: '가' }, { title: '나' }],
          items: [{ description: 'Description' }],
          additionalItems: { title: 'Title' },
        },
        choice: {
          oneOf: [{ title: '가' }, { title: '나' }],
          anyOf: [{ title: '가' }],
          allOf: [{ description: 'Description' }],
          not: { title: 'Title' },
        },
        branch: {
          if: { title: '가' },
          then: { title: '나' },
          else: { title: 'Title' },
        },
        nested: { $ref: '#/$defs/inner' },
      },
      patternProperties: { '^x-': { title: '가' } },
      additionalProperties: { description: 'Description' },
      propertyNames: { title: 'Title' },
      unevaluatedProperties: { title: '가' },
      dependentSchemas: { list: { title: '나' } },
      dependencies: { tuple: ['list'], choice: { title: '가' } },
      $defs: { inner: { type: 'object', title: 'Title' } },
      definitions: { old: { description: 'Description' } },
    });
  });

  it('keeps values from default const enum examples unchanged even if %key% changes', () => {
    const schema = {
      type: 'object',
      properties: {
        mode: {
          type: 'string',
          title: '%t%',
          enum: ['%a%', '%b%'],
          default: '%a%',
          examples: ['%b%'],
        },
        fixed: { const: '%a%' },
        object: {
          type: 'object',
          default: { title: '%t%', description: '%d%' },
          const: { title: '%t%' },
          examples: [{ title: '%t%' }],
        },
      },
    };

    expect(translateSchema(schema, ko)).toEqual({
      type: 'object',
      properties: {
        mode: {
          type: 'string',
          title: 'Title',
          enum: ['%a%', '%b%'],
          default: '%a%',
          examples: ['%b%'],
        },
        fixed: { const: '%a%' },
        object: {
          type: 'object',
          default: { title: '%t%', description: '%d%' },
          const: { title: '%t%' },
          examples: [{ title: '%t%' }],
        },
      },
    });
  });

  it('interprets properties named title or description as nested schemas rather than comments', () => {
    const schema = {
      type: 'object',
      properties: {
        title: { type: 'string', title: '%a%' },
        description: { type: 'string', description: '%b%' },
      },
      required: ['title'],
    };

    expect(translateSchema(schema, ko)).toEqual({
      type: 'object',
      properties: {
        title: { type: 'string', title: '가' },
        description: { type: 'string', description: '나' },
      },
      required: ['title'],
    });
  });

  it('keeps title and schema unchanged if not a string or object', () => {
    const schema = {
      type: 'object',
      title: 3,
      properties: { any: true, none: false },
      items: true,
    };

    expect(translateSchema(schema, ko)).toEqual(schema);
  });

  it('returns a copy without modifying the original', () => {
    const schema = {
      type: 'object',
      title: '%t%',
      properties: { text: { type: 'string', title: '%a%' } },
      oneOf: [{ title: '%b%' }],
    };
    const before = structuredClone(schema);

    const translated = translateSchema(schema, ko);

    expect(schema).toEqual(before);
    expect(translated).not.toBe(schema);
    expect(translated['properties']).not.toBe(schema.properties);
    expect(translateSchema(schema, translator(nls, 'en'))).toEqual({
      type: 'object',
      title: 'Title',
      properties: { text: { type: 'string', title: 'A' } },
      oneOf: [{ title: 'B' }],
    });
  });
});
