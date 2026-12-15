/** Exercise the installed Telegram marketplace plugin with a mocked Bot API. */
import {
  mkdir,
  mkdtemp,
  readFile,
  rm,
  symlink,
  truncate,
  writeFile,
} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import { createPluginDataStore } from '../store/plugin-data.js';
import { memoryStore } from '../test-support/fakes.js';
import type { JsonValue } from '../json.js';
import { translator } from './nls.js';
import { createPluginRepo } from './repo.js';
import {
  PLUGIN_API_VERSION,
  type PluginContext,
  type PluginNodeDef,
  type PluginPollResult,
  type PluginRepo,
  type PluginSourceDef,
} from './types.js';
import { type JsonObject } from '../json.js';
import type { PluginStore } from './contract.js';

const PLUGIN_ID = 'telegram';
const userDir = process.env.YES_CHEF_TEST_PLUGINS!;
const pluginDir = path.join(userDir, PLUGIN_ID, 'package');

/** Test fake token. It must not appear in any error messages or results. */
const TOKEN = '123456789:AAH-secret_token_value';
const API = `https://api.telegram.org/bot${TOKEN}`;

/** Global placeholder for the update hub's status. */
const HUBS = Symbol.for('yes-chef-plugin-telegram/hubs');

/**
 * Key used to store the hub in the plugin repository. The bot ID (the part before the `:` in the token), not the
 * token itself.
 */
const HUB_KEY = 'hub:123456789';

/** Type of update passed to the hub via `getUpdates`. */
const UPDATE_TYPES = ['message', 'callback_query'];

/** Plugin profile used by the receiving side (data source, asking and waiting). Only user 7 (minsu) is allowed. */
const RECEIVER = { botToken: TOKEN, allowedUsers: '7' };

const MB = 1024 * 1024;

let repo: PluginRepo;
let logs: string[];
beforeAll(async () => {
  logs = [];
  repo = createPluginRepo({
    builtinDir: null,
    userDir,
    log: (message) => logs.push(message),
  });
  await repo.load();
});

interface FetchCall {
  url: string;
  init: RequestInit;
}

/** Fake `fetch` request received by the mock. */
let calls: FetchCall[];

/** Plugin repository created anew for each test (`ctx.store`). Shared with nodes and data sources. */
let store: PluginStore;

/** Replace `fetch` with `respond`. Incoming requests are accumulated in `calls`. */
function stubFetch(
  respond: (call: FetchCall) => Response | Promise<Response>,
): void {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string | URL | Request, init: RequestInit = {}) => {
      const call = { url: String(url), init };
      calls.push(call);
      return respond(call);
    }),
  );
}

type Handler = (call: FetchCall) => Response | Promise<Response>;

/** The method name of the request (e.g., `sendMessage`) */
function methodOf(call: FetchCall | undefined): string {
  return String(call?.url).slice(API.length + 1);
}

/** Define a response for each method. Calling an undefined method results in a failure. */
function stubMethods(handlers: Record<string, Handler>): void {
  stubFetch((call) => {
    const method = methodOf(call);
    const handler = handlers[method];
    if (handler === undefined) {
      throw new Error(`Missing mock response for ${method}`);
    }
    return handler(call);
  });
}

/** Requests sent using that method */
function callsTo(method: string): FetchCall[] {
  return calls.filter((call) => methodOf(call) === method);
}

/** Clear the hub state in memory as if the app were restarted. Only the plugin repository remains. */
function clearHubs(): void {
  const hubs = (globalThis as Record<symbol, unknown>)[HUBS];
  if (hubs instanceof Map) hubs.clear();
}

beforeEach(() => {
  calls = [];
  store = memoryStore();
  // The hub state persists in global scope, so it is cleared between tests.
  clearHubs();
  // If a test does not define a response, it will fail without making actual network calls.
  stubFetch(() => {
    throw new Error('Missing mock response for fetch');
  });
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function telegramOk(result: unknown): Response {
  return Response.json({ ok: true, result });
}

function telegramError(status: number, description: string): Response {
  return Response.json(
    { ok: false, error_code: status, description },
    { status },
  );
}

/**
 * On each call, return the next list via `getUpdates`. If the list is exhausted, return an empty list. Updates
 * (like button responses) that can only be created after a question is sent are passed as a function.
 */
function batches(...lists: (unknown[] | (() => unknown[]))[]): Handler {
  let next = 0;
  return () => {
    const list = lists[next++] ?? [];
    return telegramOk(typeof list === 'function' ? list() : list);
  };
}

function deferred<T>(): { promise: Promise<T>; resolve: (value: T) => void } {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

/**
 * Advances pending promises one step at a time, passing through up to the step that reads from the hub from the
 * repository.
 */
async function settle(): Promise<void> {
  for (let i = 0; i < 50; i += 1) await Promise.resolve();
}

function contextOf(
  signal = new AbortController().signal,
  pluginStore: PluginStore = store,
): PluginContext {
  return {
    signal,
    notify: async () => {},
    updateTask: async () => {},
    store: pluginStore,
  };
}

function nodeDef(name: string): PluginNodeDef {
  const found = repo.node(`${PLUGIN_ID}/${name}`);
  if (found === null) throw new Error(`Missing node ${name}`);
  return found.def;
}

function newMessages(): PluginSourceDef {
  const found = repo.source(`${PLUGIN_ID}/new-messages`);
  if (found === null) throw new Error('Missing new-messages data source');
  return found.def;
}

function run(
  name: string,
  input: JsonObject,
  profile: JsonObject,
  ctx: PluginContext,
): Promise<unknown> {
  // When the plugin is thrown directly, it is received as a rejected promise.
  return Promise.resolve().then(() =>
    nodeDef(name).execute({ input, profile }, ctx),
  );
}

function send(
  input: JsonObject,
  profile: JsonObject = { botToken: TOKEN },
  ctx = contextOf(),
): Promise<unknown> {
  return run('send-message', input, profile, ctx);
}

function edit(
  input: JsonObject,
  profile: JsonObject = { botToken: TOKEN },
  ctx = contextOf(),
): Promise<unknown> {
  return run('edit-message', input, profile, ctx);
}

/** The `execute` of "ask and wait": sends the question and returns a polling state. */
function askStart(
  input: JsonObject,
  profile: JsonObject = RECEIVER,
  ctx = contextOf(),
): Promise<JsonValue> {
  return run('ask', input, profile, ctx) as Promise<JsonValue>;
}

/** One `poll` operation for "ask and wait". */
function askPoll(
  state: JsonValue,
  profile: JsonObject = RECEIVER,
  ctx = contextOf(),
): Promise<PluginPollResult> {
  const def = nodeDef('ask');
  if (def.poll === undefined) throw new Error('Missing poll on ask node');
  // Passes a copy of the polling state, as a workflow engine would.
  return Promise.resolve().then(() =>
    def.poll!({ state: structuredClone(state), profile }, ctx),
  );
}

/**
 * Sends the question via `execute` as a workflow engine would, and calls `poll` until completion. Returns the
 * `result` upon completion. The first confirmation timing is determined by the workflow engine, so we perform it
 * immediately here, and thereafter at intervals specified by the node's confirmation interval.
 */
async function ask(
  input: JsonObject,
  profile: JsonObject = RECEIVER,
  ctx = contextOf(),
): Promise<unknown> {
  const state = await askStart(input, profile, ctx);
  const interval = (nodeDef('ask').pollIntervalSeconds ?? 5) * 1000;
  for (;;) {
    const reply = await askPoll(state, profile, ctx);
    if (reply.done) return reply.result;
    await new Promise((resolve) => setTimeout(resolve, interval));
  }
}

function list(
  params: JsonObject = {},
  profile: JsonObject = RECEIVER,
  ctx = contextOf(),
): Promise<unknown> {
  return Promise.resolve().then(() =>
    newMessages().items({ params, profile }, ctx),
  );
}

interface Item {
  id: string;
  title: string;
  data: Record<string, unknown>;
}

async function listItems(
  params: JsonObject = {},
  profile: JsonObject = RECEIVER,
  ctx = contextOf(),
): Promise<Item[]> {
  return (await list(params, profile, ctx)) as Item[];
}

function idsOf(items: unknown): string[] {
  return (items as Item[]).map(({ id }) => id);
}

/** Error for a call that should fail. If it does not fail, the test fails. */
async function failure(promise: Promise<unknown>): Promise<Error> {
  try {
    await promise;
  } catch (error) {
    expect(error).toBeInstanceOf(Error);
    return error as Error;
  }
  throw new Error('Expected failure but succeeded');
}

/** Checks if the token is missing from anywhere (message, cause, attached properties). */
function expectNoToken(error: Error): void {
  expect(error.message).not.toContain(TOKEN);
  expect(
    JSON.stringify(error, Object.getOwnPropertyNames(error)),
  ).not.toContain(TOKEN);
}

/** Reads the request body as JSON. */
function bodyOf(call: FetchCall | undefined): unknown {
  return JSON.parse(String(call?.init.body));
}

/** One update returned by Telegram. */
function update(
  id: number,
  message: Record<string, unknown> | undefined,
): Record<string, unknown> {
  return message === undefined ? { update_id: id } : { update_id: id, message };
}

/** 2026-12-13T00:00:00.000Z */
const DATE = 1_797_120_000;

const MINSU = { id: 7, is_bot: false, first_name: 'Minsu', username: 'minsu' };
const JISU = { id: 8, is_bot: false, first_name: 'Jisu', username: 'Jisu' };
const STRANGER = {
  id: 99,
  is_bot: false,
  first_name: 'Stranger',
  username: 'stranger',
};

function textMessage(
  text: string,
  options: {
    chat?: number;
    from?: Record<string, unknown>;
    id?: number;
    replyTo?: number;
  } = {},
): Record<string, unknown> {
  return {
    message_id: options.id ?? 1,
    date: DATE,
    chat: { id: options.chat ?? 42, type: 'private' },
    from: options.from ?? MINSU,
    text,
    ...(options.replyTo !== undefined && {
      reply_to_message: {
        message_id: options.replyTo,
        date: DATE,
        chat: { id: options.chat ?? 42, type: 'private' },
        text: 'Question',
      },
    }),
  };
}

/** The base for messages without text (photos, documents, stickers). */
function bareMessage(
  fields: Record<string, unknown>,
  options: { id?: number } = {},
): Record<string, unknown> {
  return {
    message_id: options.id ?? 1,
    date: DATE,
    chat: { id: 42, type: 'private' },
    from: MINSU,
    ...fields,
  };
}

describe('reads Telegram Market plugin', () => {
  it('reads name, description, icon, and message file without error', async () => {
    const plugin = repo.get(PLUGIN_ID);

    expect(plugin?.error).toBeUndefined();
    expect(plugin).toMatchObject({
      builtin: false,
      name: '%plugin.name%',
      description: '%plugin.description%',
      version: '1.1.0',
      license: 'MIT',
    });
    expect(translator(plugin?.nls, 'ko')(plugin?.name ?? '')).toBe('텔레그램');
    expect(translator(plugin?.nls, 'en')(plugin?.name ?? '')).toBe('Telegram');
    expect(repo.hasIcon(PLUGIN_ID)).toBe(true);
    expect((await repo.readIcon(PLUGIN_ID))?.bytes).toEqual(
      new Uint8Array(await readFile(path.join(pluginDir, 'icon.svg'))),
    );
    await expect(
      readFile(path.join(pluginDir, 'icon.svg'), 'utf8'),
    ).resolves.toContain('<svg');
    expect(logs).toEqual([]);
  });

  it('outputs bot, node net, data source new-messages plugin profile settings', () => {
    const plugin = repo.get(PLUGIN_ID);

    expect(Object.keys(plugin?.profiles ?? {})).toEqual(['bot']);
    expect(Object.keys(plugin?.nodes ?? {})).toEqual([
      'send-message',
      'send-file',
      'edit-message',
      'ask',
    ]);
    expect(Object.keys(plugin?.sources ?? {})).toEqual(['new-messages']);
    for (const name of Object.keys(plugin?.nodes ?? {})) {
      expect(nodeDef(name).profile).toBe('bot');
    }
    expect(newMessages().profile).toBe('bot');
  });

  it('follows plugin distribution conventions in package.json', async () => {
    const manifest: unknown = JSON.parse(
      await readFile(path.join(pluginDir, 'package.json'), 'utf8'),
    );

    expect(manifest).toMatchObject({
      name: 'yes-chef-plugin-telegram',
      version: '1.1.0',
      description: expect.any(String),
      license: 'MIT',
      type: 'module',
      main: 'index.js',
      keywords: expect.arrayContaining(['yes-chef-plugin']),
      yesChef: {
        apiVersion: PLUGIN_API_VERSION,
        name: '%plugin.name%',
        description: '%plugin.description%',
        icon: 'icon.svg',
      },
    });
  });

  it('bot plugin profile settings receives secret token and optional default chat, allowed users', () => {
    const bot = repo.get(PLUGIN_ID)?.profiles['bot'];

    expect(bot).toMatchObject({
      name: '%profile.bot.name%',
      schema: {
        type: 'object',
        properties: {
          botToken: { type: 'string', format: 'password' },
          chatId: { type: 'string' },
          allowedUsers: { type: 'string' },
        },
        required: ['botToken'],
      },
    });
  });

  it('returns node and data source name as %key% and sets input, configuration, and result formats', () => {
    const named = {
      name: expect.stringMatching(/^%(node|source)\.[\w-]+\.name%$/),
      description: expect.stringMatching(
        /^%(node|source)\.[\w-]+\.description%$/,
      ),
    };
    const sent = {
      type: 'object',
      properties: {
        messageId: { type: 'number' },
        chatId: { type: 'string' },
      },
      required: ['messageId', 'chatId'],
    };

    expect(nodeDef('send-message')).toMatchObject({
      ...named,
      input: {
        type: 'object',
        properties: {
          text: { type: 'string' },
          chatId: { type: 'string' },
          format: { type: 'string', enum: ['text', 'html'] },
          silent: { type: 'boolean' },
          replyTo: { type: 'string' },
        },
        required: ['text'],
      },
      output: sent,
    });
    expect(nodeDef('send-file')).toMatchObject({
      ...named,
      input: {
        type: 'object',
        properties: {
          path: { type: 'string' },
          caption: { type: 'string' },
          chatId: { type: 'string' },
          photo: { type: 'boolean' },
          silent: { type: 'boolean' },
        },
        required: ['path'],
      },
      output: sent,
    });
    expect(nodeDef('edit-message')).toMatchObject({
      ...named,
      input: {
        type: 'object',
        properties: {
          messageId: { type: 'string' },
          text: { type: 'string' },
          chatId: { type: 'string' },
          format: { type: 'string', enum: ['text', 'html'] },
        },
        required: ['messageId', 'text'],
      },
    });
    // This node does not produce any result.
    expect(nodeDef('edit-message').output).toBeUndefined();
    expect(nodeDef('ask')).toMatchObject({
      ...named,
      // `execute` sends the question, and `poll` looks for the answer.
      poll: expect.any(Function),
      pollIntervalSeconds: 2,
      input: {
        type: 'object',
        properties: {
          text: { type: 'string' },
          choices: { type: 'string' },
          chatId: { type: 'string' },
          timeoutMinutes: { type: 'number' },
        },
        required: ['text'],
      },
      output: {
        type: 'object',
        properties: {
          answer: { type: 'string' },
          from: { type: 'string' },
          fromId: { type: 'string' },
          answeredAt: { type: 'string' },
        },
        required: ['answer', 'from', 'fromId', 'answeredAt'],
      },
    });
    expect(newMessages()).toMatchObject({
      ...named,
      params: {
        type: 'object',
        properties: { chatId: { type: 'string' }, command: { type: 'string' } },
      },
      output: {
        type: 'object',
        properties: {
          text: { type: 'string' },
          chatId: { type: 'string' },
          from: { type: 'string' },
          date: { type: 'string' },
          messageId: { type: 'string' },
          fromId: { type: 'string' },
          command: { type: 'string' },
          args: { type: 'string' },
          fileId: { type: 'string' },
          fileName: { type: 'string' },
          fileType: { type: 'string', enum: ['photo', 'document'] },
        },
        // Only the always-present items are required.
        required: ['text', 'chatId', 'from', 'date', 'messageId', 'fromId'],
      },
    });
  });

  it('renders icon with <img> and applies color directly', async () => {
    const svg = await readFile(path.join(pluginDir, 'icon.svg'), 'utf8');

    expect(svg).toMatch(/^<svg [^>]*xmlns="http:\/\/www\.w3\.org\/2000\/svg"/);
    expect(svg).not.toMatch(/currentColor/i);
  });
});

describe('updates hub', () => {
  /** Text messages from id to count updates. */
  function textUpdates(from: number, count: number): unknown[] {
    return Array.from({ length: count }, (_, index) =>
      update(from + index, textMessage(`Message ${from + index}`)),
    );
  }

  it('calls getUpdates with offset, time limit 0, 100 items, message and button response and confirms received updates', async () => {
    stubMethods({
      getUpdates: batches(
        [update(5, textMessage('One')), update(6, textMessage('Two'))],
        [],
      ),
    });

    const first = await list();
    const second = await list();

    expect(callsTo('getUpdates')).toHaveLength(2);
    // Initially receives all updates without an offset.
    expect(bodyOf(calls[0])).toEqual({
      timeout: 0,
      limit: 100,
      allowed_updates: UPDATE_TYPES,
    });
    // Next, receives updates from last update_id + 1, and confirms the previous ones with Telegram.
    expect(bodyOf(calls[1])).toEqual({
      offset: 7,
      timeout: 0,
      limit: 100,
      allowed_updates: UPDATE_TYPES,
    });
    expect(calls[0]?.init.method).toBe('POST');
    // Updates that have been confirmed are carried by the hub and appear in the next list as well.
    expect(idsOf(first)).toEqual(['5', '6']);
    expect(idsOf(second)).toEqual(['5', '6']);
  });

  it('keeps fetching after receiving 100 items', async () => {
    stubMethods({
      getUpdates: batches(textUpdates(1, 100), textUpdates(101, 1)),
    });

    const items = await list();

    expect(callsTo('getUpdates')).toHaveLength(2);
    expect(bodyOf(calls[1])).toMatchObject({ offset: 101 });
    expect(idsOf(items)).toHaveLength(101);
    expect(idsOf(items).at(-1)).toBe('101');
  });

  it('fetches in batches up to 10 at a time and fetches remaining ones later', async () => {
    let next = 1;
    stubMethods({
      getUpdates: () => {
        const updates = textUpdates(next, 100);
        next += 100;
        return telegramOk(updates);
      },
    });

    await list();
    expect(callsTo('getUpdates')).toHaveLength(10);

    await list();
    expect(callsTo('getUpdates')).toHaveLength(20);
    expect(bodyOf(calls[10])).toMatchObject({ offset: 1001 });
  });

  it('holds up to 2000 items and discards oldest ones when exceeding limit', async () => {
    let next = 1;
    stubMethods({
      getUpdates: () => {
        const updates = textUpdates(next, 100);
        next += 100;
        return telegramOk(updates);
      },
    });

    await list();
    await list();
    const items = await list();

    expect(idsOf(items)).toHaveLength(2000);
    expect(idsOf(items)[0]).toBe('1001');
    expect(idsOf(items).at(-1)).toBe('3000');
  });

  it('waits for one ongoing request when fetching concurrently', async () => {
    const gate = deferred<Response>();
    stubFetch(() => gate.promise);

    const first = list();
    const second = list({}, RECEIVER);
    await settle();
    expect(calls).toHaveLength(1);
    gate.resolve(telegramOk([update(1, textMessage('Shared update'))]));

    expect(idsOf(await first)).toEqual(['1']);
    expect(idsOf(await second)).toEqual(['1']);
    expect(calls).toHaveLength(1);
  });

  it('keeps shared requests running even if one caller is canceled and other callers receive results', async () => {
    const gate = deferred<Response>();
    stubFetch(() => gate.promise);
    const quitter = new AbortController();
    const stayer = new AbortController();

    const quitting = list({}, RECEIVER, contextOf(quitter.signal));
    const staying = list({}, RECEIVER, contextOf(stayer.signal));
    await settle();
    quitter.abort();

    // When one side is paused, it immediately stops waiting and receives the interruption error as-is.
    expect(await failure(quitting)).toBe(quitter.signal.reason);
    // Shared requests do not pass the caller's signal.
    expect(calls).toHaveLength(1);
    expect(calls[0]?.init.signal).not.toBe(quitter.signal);
    expect(calls[0]?.init.signal).not.toBe(stayer.signal);
    expect(calls[0]?.init.signal?.aborted).toBe(false);

    gate.resolve(telegramOk([update(3, textMessage('Continue'))]));
    expect(idsOf(await staying)).toEqual(['3']);
  });

  it('discards updates older than 24 hours', async () => {
    vi.useFakeTimers({ now: new Date('2026-12-13T00:00:00.000Z') });
    stubMethods({
      getUpdates: batches(
        [update(1, textMessage('Yesterday'))],
        [update(2, textMessage('Today'))],
      ),
    });

    expect(idsOf(await list())).toEqual(['1']);
    vi.setSystemTime(new Date('2026-12-14T00:00:01.000Z'));

    expect(idsOf(await list())).toEqual(['2']);
  });

  it("returns error with no token if shared request doesn't complete within 30 seconds and then fetches new data", async () => {
    vi.useFakeTimers();
    stubFetch(
      ({ init }) =>
        new Promise<Response>((_, reject) => {
          init.signal?.addEventListener('abort', () =>
            reject(init.signal?.reason),
          );
        }),
    );

    const pending = failure(list());
    await vi.advanceTimersByTimeAsync(30_000);
    const error = await pending;

    expect(error.message).toContain('getUpdates');
    expect(error.message).toContain('30초');
    expect(error.name).not.toBe('AbortError');
    expectNoToken(error);

    stubMethods({ getUpdates: batches([update(1, textMessage('Retry'))]) });
    expect(idsOf(await list())).toEqual(['1']);
  });

  it('keeps hub state offset and received updates when reloading plugin', async () => {
    stubMethods({
      getUpdates: batches([update(5, textMessage('Before reloading'))], []),
    });
    const before = newMessages();

    await list();
    await repo.load();

    // Upon re-reading, the module is reloaded and the definition object changes.
    expect(newMessages()).not.toBe(before);
    expect(idsOf(await list())).toEqual(['5']);
    expect(bodyOf(calls[1])).toMatchObject({ offset: 6 });
  });

  it('keeps offset received updates and question list by bot ID as key in plugin store', async () => {
    stubMethods({ getUpdates: batches([update(5, textMessage('One'))]) });

    await list();

    expect(await store.get(HUB_KEY)).toEqual({
      offset: 6,
      updates: [
        {
          update: {
            update_id: 5,
            message: {
              message_id: 1,
              date: DATE,
              text: 'One',
              chat: { id: 42 },
              from: { id: 7, username: 'minsu', first_name: 'Minsu' },
            },
          },
          receivedAt: expect.any(Number),
        },
      ],
      questions: [],
    });
  });

  it('keeps offset and received updates from store when app is restarted and does not save token to file', async () => {
    const dir = await mkdtemp(
      path.join(os.tmpdir(), 'yes-chef-telegram-data-'),
    );
    try {
      stubMethods({
        getUpdates: batches([update(5, textMessage('Before shutdown'))], []),
      });
      const before = createPluginDataStore({ dir });
      const first = await list(
        {},
        RECEIVER,
        contextOf(undefined, before.of(PLUGIN_ID)),
      );
      await before.flush();
      clearHubs();
      const after = createPluginDataStore({ dir });
      const second = await list(
        {},
        RECEIVER,
        contextOf(undefined, after.of(PLUGIN_ID)),
      );

      expect(idsOf(first)).toEqual(['5']);
      // Telegram does not send an update again, but the app is restarted and reads the update as before.
      expect(idsOf(second)).toEqual(['5']);
      expect(bodyOf(callsTo('getUpdates')[1])).toMatchObject({ offset: 6 });
      const text = await readFile(
        path.join(dir, PLUGIN_ID, 'store.json'),
        'utf8',
      );
      expect(text).toContain(HUB_KEY);
      expect(text).not.toContain(TOKEN.split(':')[1]);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('keeps only read fields on receiving side', async () => {
    const reply = {
      ...textMessage('OK', { replyTo: 900 }),
      entities: [{ type: 'bold', offset: 0, length: 2 }],
      chat: { id: 42, type: 'private', first_name: 'Minsu' },
      from: { ...MINSU, language_code: 'ko' },
      reply_to_message: {
        message_id: 900,
        date: DATE,
        chat: { id: 42, type: 'private' },
        text: 'A long original question'.repeat(100),
      },
    };
    const photo = bareMessage(
      {
        photo: [{ file_id: 'p1', file_unique_id: 'u1', width: 90, height: 90 }],
        document: { file_id: 'd1', file_name: 'a.pdf', mime_type: 'x' },
      },
      { id: 2 },
    );
    const query = {
      update_id: 3,
      callback_query: {
        id: 'cb-3',
        from: MINSU,
        chat_instance: '1',
        data: 'k:0',
        message: { ...textMessage('Question', { id: 900 }), reply_markup: {} },
      },
    };
    stubMethods({
      getUpdates: batches([update(1, reply), update(2, photo), query]),
    });

    await list();

    const saved = (await store.get(HUB_KEY)) as {
      updates: { update: unknown }[];
    };
    expect(saved.updates.map(({ update }) => update)).toEqual([
      {
        update_id: 1,
        message: {
          message_id: 1,
          date: DATE,
          text: 'OK',
          chat: { id: 42 },
          from: { id: 7, username: 'minsu', first_name: 'Minsu' },
          reply_to_message: { message_id: 900 },
        },
      },
      {
        update_id: 2,
        message: {
          message_id: 2,
          date: DATE,
          chat: { id: 42 },
          from: { id: 7, username: 'minsu', first_name: 'Minsu' },
          photo: [{ file_id: 'p1', width: 90, height: 90 }],
          document: { file_id: 'd1', file_name: 'a.pdf' },
        },
      },
      {
        update_id: 3,
        callback_query: {
          id: 'cb-3',
          data: 'k:0',
          from: { id: 7, username: 'minsu', first_name: 'Minsu' },
          message: { message_id: 900, chat: { id: 42 } },
        },
      },
    ]);
  });

  it('returns error with no token if token shape is invalid and does not request again', async () => {
    const error = await failure(
      list({}, { botToken: 'not-a-token', allowedUsers: '7' }),
    );

    expect(error.message).toMatch(/봇 토큰의 모양/);
    expect(error.message).not.toContain('not-a-token');
    expect(calls).toEqual([]);
  });

  it('returns Telegram 409 reason if webhook is triggered', async () => {
    stubFetch(() =>
      telegramError(
        409,
        "Conflict: can't use getUpdates method while webhook is active; use deleteWebhook to delete the webhook first",
      ),
    );

    const error = await failure(list());

    expect(error.message).toContain('getUpdates');
    expect(error.message).toContain('409');
    expect(error.message).toContain('deleteWebhook');
    expectNoToken(error);
  });
});

describe('allows authorized users', () => {
  const messages = [
    update(1, textMessage('Minsu', { from: MINSU })),
    update(2, textMessage('Jisu', { from: JISU })),
    update(3, textMessage('Stranger', { from: STRANGER })),
    update(
      4,
      textMessage('Unnamed user', {
        from: { id: 10, first_name: 'Anonymous' },
      }),
    ),
    update(5, { ...textMessage('Missing sender'), from: undefined }),
  ];

  it('matches user ID from id and username from @ case-insensitively', async () => {
    stubMethods({ getUpdates: batches(messages) });

    const items = await list({}, { botToken: TOKEN, allowedUsers: '7, @JISU' });

    expect(idsOf(items)).toEqual(['1', '2']);
  });

  it('matches name without @ as user name', async () => {
    stubMethods({ getUpdates: batches(messages) });

    const items = await list({}, { botToken: TOKEN, allowedUsers: 'jisu' });

    expect(idsOf(items)).toEqual(['2']);
  });

  it.each([undefined, '', '  ', ' , ,', '@'])(
    'rejects missing allowed users (%j) before sending a request',
    async (allowedUsers) => {
      const profile: JsonObject = { botToken: TOKEN };
      if (allowedUsers !== undefined) profile['allowedUsers'] = allowedUsers;

      const error = await failure(list({}, profile));

      expect(error.message).toMatch(/허용 사용자/);
      expect(calls).toEqual([]);
    },
  );

  it('rejects missing allowed users before sending a question', async () => {
    const error = await failure(
      ask({ text: 'Deploy now?', chatId: '42' }, { botToken: TOKEN }),
    );

    expect(error.message).toMatch(/허용 사용자/);
    expect(calls).toEqual([]);
  });

  it('keeps sending node without using allowed users', async () => {
    stubMethods({
      sendMessage: () =>
        telegramOk({ message_id: 1, date: DATE, chat: { id: 42 } }),
    });

    await expect(send({ text: 'Hello', chatId: '42' })).resolves.toEqual({
      messageId: 1,
      chatId: '42',
    });
  });
});

describe('checks telegram settings', () => {
  function button(id: string) {
    const item = repo.get(PLUGIN_ID)!.profiles.bot!.details?.[id];
    if (item?.kind !== 'button') throw new Error(id);
    return item;
  }
  it('keeps connection check with only getMe and sends one silent message to saved default chat', async () => {
    stubMethods({
      getMe: () => telegramOk({ id: 123456789 }),
      sendMessage: () => telegramOk({ message_id: 99 }),
    });
    const profile = { botToken: TOKEN, chatId: '42' };
    const signal = new AbortController().signal;
    await button('check-bot').execute({ profile, signal });
    expect(calls.map(methodOf)).toEqual(['getMe']);
    expect(bodyOf(calls[0])).toEqual({});
    expect(calls[0]!.init.signal).toBe(signal);
    await expect(
      button('test-message').execute({ profile: { botToken: TOKEN }, signal }),
    ).rejects.toThrow();
    expect(calls).toHaveLength(1);
    await button('test-message').execute({ profile, signal });
    expect(calls.map(methodOf)).toEqual(['getMe', 'sendMessage']);
    expect(bodyOf(calls[1])).toEqual({
      chat_id: '42',
      text: expect.stringContaining('yes-chef'),
      disable_notification: true,
    });
    expect(profile.chatId).toBe('42');
  });

  it('keeps failed connection if token shape is wrong or bot info missing in API response', async () => {
    const signal = new AbortController().signal;
    stubMethods({ getMe: () => telegramOk({}) });
    await expect(
      button('check-bot').execute({ profile: { botToken: 'bad' }, signal }),
    ).rejects.toThrow();
    expect(calls).toHaveLength(0);
    await expect(
      button('check-bot').execute({ profile: { botToken: TOKEN }, signal }),
    ).rejects.toThrow();
  });
});

describe('sends message node (send-message)', () => {
  const sent = {
    message_id: 501,
    date: DATE,
    chat: { id: 42, type: 'private' },
    text: 'Hello',
  };

  /** Each sendMessage increments the message ID by one. */
  function counting(): Handler {
    let id = 500;
    return () => telegramOk({ ...sent, message_id: ++id });
  }

  function sentTexts(): string[] {
    return callsTo('sendMessage').map(
      (call) => (bodyOf(call) as { text: string }).text,
    );
  }

  it('posts sendMessage as JSON body and returns message ID and chat ID', async () => {
    stubFetch(() => telegramOk(sent));
    const ctx = contextOf();

    const result = await send(
      { text: 'Hello', chatId: '42' },
      { botToken: TOKEN },
      ctx,
    );

    expect(result).toEqual({ messageId: 501, chatId: '42' });
    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe(`${API}/sendMessage`);
    expect(calls[0]?.init.method).toBe('POST');
    expect(new Headers(calls[0]?.init.headers).get('content-type')).toBe(
      'application/json',
    );
    expect(bodyOf(calls[0])).toEqual({ chat_id: '42', text: 'Hello' });
    // When a user pauses, the request is also halted by passing ctx.signal.
    expect(calls[0]?.init.signal).toBe(ctx.signal);
  });

  it("keeps input chat before plugin profile's default chat", async () => {
    stubFetch(() => telegramOk(sent));

    await send(
      { text: 'Hello', chatId: '42' },
      { botToken: TOKEN, chatId: '99' },
    );

    expect(bodyOf(calls[0])).toEqual({ chat_id: '42', text: 'Hello' });
  });

  it("returns plugin profile's default chat when no input chat", async () => {
    stubFetch(() =>
      telegramOk({ ...sent, chat: { id: -100123, type: 'group' } }),
    );

    const result = await send(
      { text: 'Hello' },
      { botToken: TOKEN, chatId: '-100123' },
    );

    expect(bodyOf(calls[0])).toEqual({ chat_id: '-100123', text: 'Hello' });
    expect(result).toEqual({ messageId: 501, chatId: '-100123' });
  });

  it('treats empty input chat as invalid', async () => {
    stubFetch(() => telegramOk(sent));

    await send(
      { text: 'Hello', chatId: '  ' },
      { botToken: TOKEN, chatId: '42' },
    );

    expect(bodyOf(calls[0])).toEqual({ chat_id: '42', text: 'Hello' });
  });

  it('keeps silent and throws when no chat in input or profile', async () => {
    const error = await failure(send({ text: 'Hello' }));

    expect(error.message).toMatch(/채팅/);
    expect(calls).toEqual([]);
  });

  it('keeps silent and throws when plugin profile has no token', async () => {
    const error = await failure(send({ text: 'Hello', chatId: '42' }, {}));

    expect(error.message).toMatch(/토큰/);
    expect(calls).toEqual([]);
  });

  it('keeps silent and throws when content is only whitespace', async () => {
    const error = await failure(send({ text: ' \n ', chatId: '42' }));

    expect(error.message).toMatch(/내용/);
    expect(calls).toEqual([]);
  });

  it('passes parse_mode when format is html, disables notification when quiet is set', async () => {
    stubFetch(() => telegramOk(sent));

    await send({
      text: '<b>Done</b>',
      chatId: '42',
      format: 'html',
      silent: true,
    });
    await send({ text: 'Done', chatId: '42', format: 'text', silent: false });

    expect(bodyOf(calls[0])).toEqual({
      chat_id: '42',
      text: '<b>Done</b>',
      parse_mode: 'HTML',
      disable_notification: true,
    });
    expect(bodyOf(calls[1])).toEqual({ chat_id: '42', text: 'Done' });
  });

  it("converts reply message ID to number and sends as reply even if message doesn't exist", async () => {
    stubFetch(() => telegramOk(sent));

    await send({ text: 'Confirmed', chatId: '42', replyTo: ' 77 ' });

    expect(bodyOf(calls[0])).toEqual({
      chat_id: '42',
      text: 'Confirmed',
      reply_parameters: { message_id: 77, allow_sending_without_reply: true },
    });
  });

  it('keeps silent and throws when reply message ID is not a number', async () => {
    const error = await failure(
      send({ text: 'Hello', chatId: '42', replyTo: 'abc' }),
    );

    expect(error.message).toMatch(/답장할 메시지 ID/);
    expect(calls).toEqual([]);
  });

  it('sends in one go when length is 4096', async () => {
    stubFetch(counting());

    await send({ text: '가'.repeat(4096), chatId: '42' });

    expect(sentTexts()).toEqual(['가'.repeat(4096)]);
  });

  it("keeps message boundary split at 4096 characters and returns the first chunk's message ID", async () => {
    stubFetch(counting());
    const first = `${'가'.repeat(3000)}\n${'나'.repeat(1000)}`;
    const second = '다'.repeat(3000);

    const result = await send({ text: `${first}\n${second}`, chatId: '42' });

    expect(sentTexts()).toEqual([first, second]);
    expect(result).toEqual({ messageId: 501, chatId: '42' });
  });

  it('splits on whitespace when no line boundary exists', async () => {
    stubFetch(counting());
    const text = `${'가'.repeat(99)} `.repeat(50).trimEnd();

    await send({ text, chatId: '42' });

    const texts = sentTexts();
    expect(texts).toHaveLength(2);
    expect(texts[0]?.length).toBeLessThanOrEqual(4096);
    expect(texts[0]).toMatch(/가$/);
    expect(texts.join(' ')).toBe(text);
  });

  it('forcibly splits when neither line nor whitespace boundaries exist but preserves gate pairs intact', async () => {
    stubFetch(counting());
    // Emojis after 'a' start at odd positions, so the 4096th position is the first half of the emoji.
    const text = `a${'😀'.repeat(3000)}`;

    await send({ text, chatId: '42' });

    const texts = sentTexts();
    expect(texts.map((chunk) => chunk.length)).toEqual([4095, 1906]);
    expect(texts.every((chunk) => chunk.isWellFormed())).toBe(true);
    expect(texts.join('')).toBe(text);
  });

  it('sends replies only to the first chunk and quietly sends format to all chunks', async () => {
    stubFetch(counting());

    await send({
      text: `${'가'.repeat(4000)}\n${'나'.repeat(4000)}`,
      chatId: '42',
      replyTo: '77',
      format: 'html',
      silent: true,
    });

    const bodies = callsTo('sendMessage').map((call) => bodyOf(call));
    expect(bodies).toEqual([
      {
        chat_id: '42',
        text: '가'.repeat(4000),
        parse_mode: 'HTML',
        disable_notification: true,
        reply_parameters: { message_id: 77, allow_sending_without_reply: true },
      },
      {
        chat_id: '42',
        text: '나'.repeat(4000),
        parse_mode: 'HTML',
        disable_notification: true,
      },
    ]);
  });

  it('returns method, HTTP status, and reason when Telegram rejects', async () => {
    stubFetch(() => telegramError(400, 'Bad Request: chat not found'));

    const error = await failure(send({ text: 'Hello', chatId: '42' }));

    expect(error.message).toContain('sendMessage');
    expect(error.message).toContain('400');
    expect(error.message).toContain('Bad Request: chat not found');
    expectNoToken(error);
  });

  it("hides token in Telegram's reason even if token is present", async () => {
    stubFetch(() => telegramError(401, `Unauthorized: bot${TOKEN}`));

    const error = await failure(send({ text: 'Hello', chatId: '42' }));

    expect(error.message).toContain('Unauthorized');
    expectNoToken(error);
  });

  it('returns HTTP status when non-JSON error response is received', async () => {
    stubFetch(() => new Response('<html>Bad Gateway</html>', { status: 502 }));

    const error = await failure(send({ text: 'Hello', chatId: '42' }));

    expect(error.message).toContain('sendMessage');
    expect(error.message).toContain('502');
    expectNoToken(error);
  });

  it('throws error when body is not JSON despite successful status', async () => {
    stubFetch(() => new Response('<html>hello</html>', { status: 200 }));

    const error = await failure(send({ text: 'Hello', chatId: '42' }));

    expect(error.message).toContain('sendMessage');
    expectNoToken(error);
  });

  it('throws new error with missing address (token) when request cannot be sent', async () => {
    stubFetch(() => {
      throw new TypeError(`request to ${API}/sendMessage failed`, {
        cause: Object.assign(
          new Error(`getaddrinfo ENOTFOUND api.telegram.org ${API}`),
          { code: 'ENOTFOUND' },
        ),
      });
    });

    const error = await failure(send({ text: 'Hello', chatId: '42' }));

    expect(error.message).toContain('sendMessage');
    expect(error.message).toContain('ENOTFOUND');
    // If the original error is set as the cause, the log retains the address containing the token.
    expect(error.cause).toBeUndefined();
    expectNoToken(error);
  });

  it('throws interruption error as-is', async () => {
    const controller = new AbortController();
    stubFetch(({ init }) => {
      init.signal?.throwIfAborted();
      return telegramOk(sent);
    });
    controller.abort();

    const error = await failure(
      send(
        { text: 'Hello', chatId: '42' },
        { botToken: TOKEN },
        contextOf(controller.signal),
      ),
    );

    expect(error).toBe(controller.signal.reason);
    expect(error.name).toBe('AbortError');
  });
});

describe('returns a file node', () => {
  const sentFile = {
    message_id: 601,
    date: DATE,
    chat: { id: 42, type: 'private' },
  };
  let root: string;
  let workspace: string;
  let outside: string;

  beforeEach(async () => {
    root = await mkdtemp(path.join(os.tmpdir(), 'yes-chef-telegram-'));
    workspace = path.join(root, 'workspace');
    outside = path.join(root, 'outside');
    await mkdir(path.join(workspace, 'out'), { recursive: true });
    await mkdir(outside);
    await writeFile(path.join(workspace, 'review.md'), '# Review\nLooks good');
    await writeFile(path.join(workspace, 'out', 'chart.png'), 'png');
    await writeFile(path.join(outside, 'secret.txt'), 'secret');
  });

  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });

  function taskContext(signal = new AbortController().signal): PluginContext {
    return {
      signal,
      notify: async () => {},
      updateTask: async () => {},
      store,
      task: { id: 'task-1', workflow: 'review', workspace },
    };
  }

  function sendFile(
    input: JsonObject,
    ctx: PluginContext = taskContext(),
  ): Promise<unknown> {
    return run('send-file', input, { botToken: TOKEN }, ctx);
  }

  function formOf(call: FetchCall | undefined): FormData {
    expect(call?.init.body).toBeInstanceOf(FormData);
    return call?.init.body as FormData;
  }

  it('sends document to sendDocument with multipart/form-data keeping the file name', async () => {
    stubFetch(() => telegramOk(sentFile));
    const ctx = taskContext();

    const result = await sendFile(
      { path: 'review.md', caption: 'Review result', chatId: '42' },
      ctx,
    );

    expect(result).toEqual({ messageId: 601, chatId: '42' });
    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe(`${API}/sendDocument`);
    expect(calls[0]?.init.method).toBe('POST');
    // The content-type is delegated to fetch.
    expect(new Headers(calls[0]?.init.headers).get('content-type')).toBeNull();
    expect(calls[0]?.init.signal).toBe(ctx.signal);
    const form = formOf(calls[0]);
    expect(form.get('chat_id')).toBe('42');
    expect(form.get('caption')).toBe('Review result');
    expect(form.get('disable_notification')).toBeNull();
    const file = form.get('document') as File;
    expect(file).toBeInstanceOf(Blob);
    expect(file.name).toBe('review.md');
    await expect(file.text()).resolves.toBe('# Review\nLooks good');
    expect(JSON.stringify(result)).not.toContain(TOKEN);
  });

  it('sends photo as photo if sending as photo, disables notification if sending silently', async () => {
    stubFetch(() => telegramOk(sentFile));

    await sendFile({
      path: 'out/chart.png',
      chatId: '42',
      photo: true,
      silent: true,
    });

    expect(calls[0]?.url).toBe(`${API}/sendPhoto`);
    const form = formOf(calls[0]);
    expect((form.get('photo') as File).name).toBe('chart.png');
    expect(form.get('document')).toBeNull();
    expect(form.get('caption')).toBeNull();
    expect(form.get('disable_notification')).toBe('true');
  });

  it('receives absolute paths within workspace', async () => {
    stubFetch(() => telegramOk(sentFile));

    await sendFile({ path: path.join(workspace, 'review.md'), chatId: '42' });

    expect((formOf(calls[0]).get('document') as File).name).toBe('review.md');
  });

  it.each([
    ['a relative path outside the workspace', () => '../outside/secret.txt'],
    [
      'an absolute path outside the workspace',
      () => path.join(outside, 'secret.txt'),
    ],
  ])('rejects %s without sending a request', async (_, target) => {
    const error = await failure(sendFile({ path: target(), chatId: '42' }));

    expect(error.message).toMatch(/워크스페이스 밖/);
    expect(calls).toEqual([]);
  });

  it('throws without request for links outside workspace', async () => {
    await symlink(
      path.join(outside, 'secret.txt'),
      path.join(workspace, 'link.txt'),
    );
    await symlink(outside, path.join(workspace, 'linked'));

    const file = await failure(sendFile({ path: 'link.txt', chatId: '42' }));
    const folder = await failure(
      sendFile({ path: 'linked/secret.txt', chatId: '42' }),
    );

    expect(file.message).toMatch(/워크스페이스 밖/);
    expect(folder.message).toMatch(/워크스페이스 밖/);
    expect(calls).toEqual([]);
  });

  it('sends links within workspace', async () => {
    stubFetch(() => telegramOk(sentFile));
    await symlink(
      path.join(workspace, 'review.md'),
      path.join(workspace, 'latest.md'),
    );

    await sendFile({ path: 'latest.md', chatId: '42' });

    expect((formOf(calls[0]).get('document') as File).name).toBe('latest.md');
  });

  it('throws without request if file does not exist or is a folder', async () => {
    const missing = await failure(sendFile({ path: 'nope.md', chatId: '42' }));
    const folder = await failure(sendFile({ path: 'out', chatId: '42' }));

    expect(missing.message).toMatch(/없습니다/);
    expect(missing.message).toContain('nope.md');
    expect(folder.message).toMatch(/파일이 아닙니다/);
    expect(calls).toEqual([]);
  });

  it('throws without request if document exceeds 50MB or photo exceeds 10MB', async () => {
    // It's a file increased in size but with no content.
    await writeFile(path.join(workspace, 'big.zip'), '');
    await truncate(path.join(workspace, 'big.zip'), 50 * MB + 1);
    await writeFile(path.join(workspace, 'big.png'), '');
    await truncate(path.join(workspace, 'big.png'), 10 * MB + 1);

    const document = await failure(sendFile({ path: 'big.zip', chatId: '42' }));
    const photo = await failure(
      sendFile({ path: 'big.png', chatId: '42', photo: true }),
    );

    expect(document.message).toMatch(/50MB/);
    expect(photo.message).toMatch(/10MB/);
    expect(calls).toEqual([]);
  });

  it('sends file without caption if caption exceeds 1024 characters, appends caption as message', async () => {
    stubMethods({
      sendDocument: () => telegramOk(sentFile),
      sendMessage: () =>
        telegramOk({ message_id: 602, date: DATE, chat: { id: 42 } }),
    });
    const caption = '캡'.repeat(1025);

    const result = await sendFile({
      path: 'review.md',
      chatId: '42',
      caption,
      silent: true,
    });

    expect(calls.map(methodOf)).toEqual(['sendDocument', 'sendMessage']);
    expect(formOf(calls[0]).get('caption')).toBeNull();
    expect(bodyOf(calls[1])).toEqual({
      chat_id: '42',
      text: caption,
      disable_notification: true,
    });
    // The result is a file message.
    expect(result).toEqual({ messageId: 601, chatId: '42' });
  });

  it('attaches caption to file', async () => {
    stubFetch(() => telegramOk(sentFile));
    const caption = '캡'.repeat(1024);

    await sendFile({ path: 'review.md', chatId: '42', caption });

    expect(calls).toHaveLength(1);
    expect(formOf(calls[0]).get('caption')).toBe(caption);
  });

  it('skips request if workspace is unknown', async () => {
    const error = await failure(
      sendFile({ path: 'review.md', chatId: '42' }, contextOf()),
    );

    expect(error.message).toMatch(/워크스페이스/);
    expect(calls).toEqual([]);
  });

  it('rejects if telegram refuses and includes method and reason without token', async () => {
    stubFetch(() => telegramError(413, 'Request Entity Too Large'));

    const error = await failure(sendFile({ path: 'review.md', chatId: '42' }));

    expect(error.message).toContain('sendDocument');
    expect(error.message).toContain('413');
    expectNoToken(error);
  });
});

describe('edit message node', () => {
  it('calls editMessageText with message ID as number and does not return result', async () => {
    stubFetch(() => telegramOk({ message_id: 501, chat: { id: 42 } }));
    const ctx = contextOf();

    const result = await edit(
      { messageId: '501', text: '<b>50%</b>', chatId: '42', format: 'html' },
      { botToken: TOKEN },
      ctx,
    );

    expect(result).toBeUndefined();
    expect(calls[0]?.url).toBe(`${API}/editMessageText`);
    expect(bodyOf(calls[0])).toEqual({
      chat_id: '42',
      message_id: 501,
      text: '<b>50%</b>',
      parse_mode: 'HTML',
    });
    expect(calls[0]?.init.signal).toBe(ctx.signal);
  });

  it('uses default chat from plugin profile if chat is missing in input', async () => {
    stubFetch(() => telegramOk(true));

    await edit(
      { messageId: '501', text: 'Done' },
      { botToken: TOKEN, chatId: '42' },
    );

    expect(bodyOf(calls[0])).toEqual({
      chat_id: '42',
      message_id: 501,
      text: 'Done',
    });
  });

  it('treats refusal as success if telegram says no change', async () => {
    stubFetch(() =>
      telegramError(
        400,
        'Bad Request: message is not modified: specified new message content and reply markup are exactly the same as a current content and reply markup of the message',
      ),
    );

    await expect(
      edit({ messageId: '501', text: 'Same text', chatId: '42' }),
    ).resolves.toBeUndefined();
  });

  it('rejects with reason and without token for other refusals', async () => {
    stubFetch(() => telegramError(400, "Bad Request: message can't be edited"));

    const error = await failure(
      edit({ messageId: '501', text: 'Fixed', chatId: '42' }),
    );

    expect(error.message).toContain('editMessageText');
    expect(error.message).toContain("message can't be edited");
    expectNoToken(error);
  });

  it('skips request if exceeds 4096 characters', async () => {
    const error = await failure(
      edit({ messageId: '501', text: '가'.repeat(4097), chatId: '42' }),
    );

    expect(error.message).toMatch(/4096/);
    expect(calls).toEqual([]);
  });

  it('skips request if message ID is not a number', async () => {
    const error = await failure(
      edit({ messageId: 'five hundred', text: 'Fixed', chatId: '42' }),
    );

    expect(error.message).toMatch(/메시지 ID/);
    expect(calls).toEqual([]);
  });
});

describe('keeps ask node', () => {
  const question = {
    message_id: 900,
    date: DATE,
    chat: { id: 42, type: 'private' },
    text: 'Deploy now?',
  };

  interface Keyboard {
    reply_markup: {
      inline_keyboard: { text: string; callback_data: string }[][];
    };
  }

  /** The callback_data of the sent question's button */
  function buttonData(index: number): string {
    const body = bodyOf(callsTo('sendMessage')[0]) as Keyboard;
    return body.reply_markup.inline_keyboard[index]?.[0]?.callback_data ?? '';
  }

  /** The update upon button press */
  function press(
    id: number,
    index: number,
    from: Record<string, unknown> = MINSU,
    messageId = 900,
  ): Record<string, unknown> {
    return {
      update_id: id,
      callback_query: {
        id: `cb-${id}`,
        from,
        chat_instance: '1',
        data: buttonData(index),
        message: { ...question, message_id: messageId },
      },
    };
  }

  /** Default value of the method response. The question is sent as message 900. */
  function askMethods(
    getUpdates: Handler,
    extra: Record<string, Handler> = {},
  ) {
    stubMethods({
      sendMessage: () => telegramOk(question),
      getUpdates,
      answerCallbackQuery: () => telegramOk(true),
      editMessageText: () => telegramOk(question),
      editMessageReplyMarkup: () => telegramOk(question),
      ...extra,
    });
  }

  it('returns only question on execute and polling state', async () => {
    vi.useFakeTimers({ now: new Date('2026-12-13T00:00:00.000Z') });
    askMethods(() => telegramOk([]));

    const timed = await askStart({
      text: 'Deploy now?',
      choices: 'Approve, Reject',
      chatId: '42',
      timeoutMinutes: 30,
    });
    const open = await askStart({ text: 'When?', chatId: '42' });

    expect(timed).toEqual({
      chatId: '42',
      messageId: 900,
      key: expect.stringMatching(/^[0-9a-f]{16}$/),
      choices: ['Approve', 'Reject'],
      question: 'Deploy now?',
      minutes: 30,
      // Time limit (in ms) since the question was sent
      deadline: Date.parse('2026-12-13T00:30:00.000Z'),
    });
    expect(open).toMatchObject({ choices: [], minutes: null, deadline: null });
    // The answer is found by polling.
    expect(callsTo('getUpdates')).toEqual([]);
    expect(JSON.stringify([timed, open])).not.toContain(TOKEN);
  });

  it('returns done: false if no answer, done: true with result if answer', async () => {
    askMethods(batches([], () => [press(1, 0)]));
    const state = await askStart({
      text: 'Deploy now?',
      choices: 'Approve',
      chatId: '42',
    });

    await expect(askPoll(state)).resolves.toEqual({ done: false });
    await expect(askPoll(state)).resolves.toEqual({
      done: true,
      result: {
        answer: 'Approve',
        from: 'minsu',
        fromId: '7',
        answeredAt: expect.any(String),
      },
    });
    expect(callsTo('sendMessage')).toHaveLength(1);
    expect(callsTo('getUpdates')).toHaveLength(2);
  });

  it('keeps polling state on restart and does not resend question', async () => {
    askMethods(() => telegramOk([press(1, 1)]));
    const state = await askStart({
      text: 'Deploy now?',
      choices: 'Approve, Reject',
      chatId: '42',
    });
    clearHubs();

    await expect(askPoll(state)).resolves.toMatchObject({
      done: true,
      result: { answer: 'Reject', fromId: '7' },
    });
    expect(callsTo('sendMessage')).toHaveLength(1);
    // Closes the question with the question text stored in polling state.
    expect(callsTo('editMessageText').map(bodyOf)).toEqual([
      expect.objectContaining({ text: 'Deploy now?\n\n→ Reject (@minsu)' }),
    ]);
  });

  it('reads question list from store on restart and does not send new message', async () => {
    askMethods(
      batches([
        update(1, textMessage('Deploy tomorrow', { id: 14, replyTo: 900 })),
        update(2, textMessage('/review 12', { id: 15 })),
      ]),
    );
    await askStart({ text: 'When should we deploy?', chatId: '42' });
    clearHubs();

    expect(idsOf(await list())).toEqual(['2']);
  });

  it('returns done: false if polling timeout and closes question with reason', async () => {
    vi.useFakeTimers({ now: new Date('2026-12-13T00:00:00.000Z') });
    askMethods(() => telegramOk([]));
    const state = await askStart({
      text: 'Deploy now?',
      choices: 'Approve, Reject',
      chatId: '42',
      timeoutMinutes: 1,
    });
    await expect(askPoll(state)).resolves.toEqual({ done: false });
    clearHubs();
    vi.setSystemTime(new Date('2026-12-13T00:05:00.000Z'));

    const error = await failure(askPoll(state));

    expect(error.message).toMatch(/1분 동안 답이 없었습니다/);
    expectNoToken(error);
    expect(callsTo('editMessageReplyMarkup').map(bodyOf)).toEqual([
      {
        chat_id: '42',
        message_id: 900,
        reply_markup: { inline_keyboard: [] },
      },
    ]);
  });

  it('returns done: false if fetch fails temporarily', async () => {
    askMethods(() => {
      throw new TypeError(`fetch failed: ${API}/getUpdates`);
    });
    const state = await askStart({ text: 'Deploy now?', chatId: '42' });

    await expect(askPoll(state)).resolves.toEqual({ done: false });
  });

  it('polls read plugin profile again each time with token and allowed users', async () => {
    askMethods(() => telegramOk([press(1, 0)]));
    const state = await askStart({
      text: 'Deploy now?',
      choices: 'Approve',
      chatId: '42',
    });

    // If Min-su is removed from allowed users, Min-su's button is not an answer.
    await expect(
      askPoll(state, { botToken: TOKEN, allowedUsers: '8' }),
    ).resolves.toEqual({ done: false });
    const error = await failure(askPoll(state, { botToken: TOKEN }));
    expect(error.message).toMatch(/허용 사용자/);
  });

  it('if polling state shape is wrong, throws without requesting', async () => {
    const error = await failure(askPoll({ chatId: '42' }));

    expect(error.message).toMatch(/폴링 상태/);
    expect(calls).toEqual([]);
  });

  it('returns the text of the clicked button as answer when sending options as buttons', async () => {
    askMethods(() => telegramOk([press(1, 1)]));

    const result = await ask({
      text: 'Deploy now?',
      choices: ' Approve , Reject ,',
      chatId: '42',
    });

    expect(result).toEqual({
      answer: 'Reject',
      from: 'minsu',
      fromId: '7',
      answeredAt: expect.any(String),
    });
    const { answeredAt } = result as { answeredAt: string };
    expect(new Date(answeredAt).toISOString()).toBe(answeredAt);
    expect(JSON.stringify(result)).not.toContain(TOKEN);

    expect(bodyOf(callsTo('sendMessage')[0])).toEqual({
      chat_id: '42',
      text: 'Deploy now?',
      reply_markup: {
        inline_keyboard: [
          [{ text: 'Approve', callback_data: expect.any(String) }],
          [{ text: 'Reject', callback_data: expect.any(String) }],
        ],
      },
    });
    // Each question includes a random value plus question number, staying within Telegram's 64-byte limit.
    const [approve, reject] = [buttonData(0), buttonData(1)];
    expect(approve).not.toBe(reject);
    expect(approve.split(':')[0]).toBe(reject.split(':')[0]);
    expect(new TextEncoder().encode(approve).length).toBeLessThanOrEqual(64);

    expect(callsTo('answerCallbackQuery').map(bodyOf)).toEqual([
      { callback_query_id: 'cb-1' },
    ]);
    // Remove buttons from questions and append the selected answer along with the user who answered.
    expect(callsTo('editMessageText').map(bodyOf)).toEqual([
      {
        chat_id: '42',
        message_id: 900,
        text: 'Deploy now?\n\n→ Reject (@minsu)',
        reply_markup: { inline_keyboard: [] },
      },
    ]);
  });

  it('does not treat a response missing button number as the first option', async () => {
    askMethods(() => {
      const update = press(1, 0);
      Object.assign(update.callback_query as object, {
        data: buttonData(0).replace(/0$/, ''),
      });
      return telegramOk([update, press(2, 1)]);
    });
    const state = await askStart({
      text: 'Deploy now?',
      choices: 'Approve, Reject',
      chatId: '42',
    });
    await expect(askPoll(state)).resolves.toMatchObject({
      done: true,
      result: { answer: 'Reject' },
    });
    expect(callsTo('answerCallbackQuery').map(bodyOf)).toEqual([
      { callback_query_id: 'cb-2' },
    ]);
  });

  it.each(['answerCallbackQuery', 'editMessageText'])(
    'finds previously received button answer when resumed during %s',
    async (method) => {
      const controller = new AbortController();
      askMethods(
        batches(() => [press(1, 1)], []),
        {
          [method]: () => {
            if (controller.signal.aborted) return telegramOk(true);
            controller.abort();
            throw controller.signal.reason;
          },
        },
      );
      const state = await askStart({
        text: 'Deploy now?',
        choices: 'Approve, Reject',
        chatId: '42',
      });
      const aborted = await failure(
        askPoll(state, RECEIVER, contextOf(controller.signal)),
      );
      expect(aborted).toBe(controller.signal.reason);
      await expect(askPoll(state)).resolves.toMatchObject({
        done: true,
        result: { answer: 'Reject' },
      });
      expect(callsTo('sendMessage')).toHaveLength(1);
    },
  );

  it('assigns a different random value for each question', async () => {
    let next = 0;
    askMethods(() => telegramOk([press(++next, 0)]));

    await ask({ text: 'One?', choices: 'Yes', chatId: '42' });
    const first = buttonData(0);
    calls = [];
    await ask({ text: 'Two?', choices: 'Yes', chatId: '42' });

    expect(buttonData(0).split(':')[0]).not.toBe(first.split(':')[0]);
  });

  it('returns answer even if question message cannot be changed', async () => {
    askMethods(() => telegramOk([press(1, 0)]), {
      answerCallbackQuery: () => telegramError(400, 'query is too old'),
      editMessageText: () =>
        telegramError(400, 'Bad Request: message to edit not found'),
    });

    await expect(
      ask({ text: 'Deploy now?', choices: 'Approve, Reject', chatId: '42' }),
    ).resolves.toMatchObject({ answer: 'Approve' });
  });

  it("when no options exist, sends reply request and returns user's reply text as answer", async () => {
    askMethods(() =>
      telegramOk([
        // Skip messages that are single replies, non-reply messages, or replies from unfamiliar users.
        update(1, textMessage('Unrelated', { id: 11, replyTo: 899 })),
        update(2, textMessage('Plain message', { id: 12 })),
        update(
          3,
          textMessage('I will decide', {
            id: 13,
            replyTo: 900,
            from: STRANGER,
          }),
        ),
        update(4, textMessage('Deploy tomorrow', { id: 14, replyTo: 900 })),
      ]),
    );

    const result = await ask({ text: 'When should we deploy?', chatId: '42' });

    expect(bodyOf(callsTo('sendMessage')[0])).toEqual({
      chat_id: '42',
      text: 'When should we deploy?',
      reply_markup: { force_reply: true },
    });
    expect(result).toEqual({
      answer: 'Deploy tomorrow',
      from: 'minsu',
      fromId: '7',
      answeredAt: '2026-12-13T00:00:00.000Z',
    });
    expect(callsTo('answerCallbackQuery')).toEqual([]);
    expect(callsTo('editMessageText')).toEqual([]);
  });

  it('does not add a single reply to new message list', async () => {
    askMethods(
      batches([
        update(1, textMessage('Deploy tomorrow', { id: 14, replyTo: 900 })),
        update(2, textMessage('/review 12', { id: 15 })),
      ]),
    );

    await ask({ text: 'When should we deploy?', chatId: '42' });
    const items = await list();

    expect(idsOf(items)).toEqual(['2']);
  });

  it("alerts once that non-allowed user's button has no permission and continues waiting", async () => {
    vi.useFakeTimers();
    askMethods(
      batches(
        // Ignore buttons from unfamiliar users or buttons from previous questions.
        () => [press(1, 0, STRANGER), press(2, 0, MINSU, 901)],
        [],
        () => [press(3, 1)],
      ),
    );

    const pending = ask({
      text: 'Deploy now?',
      choices: 'Approve, Reject',
      chatId: '42',
    });
    await vi.advanceTimersByTimeAsync(4000);

    await expect(pending).resolves.toMatchObject({
      answer: 'Reject',
      fromId: '7',
    });
    expect(callsTo('getUpdates')).toHaveLength(3);
    // Do not renotify about buttons held by the hub for unfamiliar users.
    expect(callsTo('answerCallbackQuery').map(bodyOf)).toEqual([
      { callback_query_id: 'cb-1', text: expect.stringMatching(/권한/) },
      { callback_query_id: 'cb-3' },
    ]);
  });

  it('removes button after timeout and throws reason', async () => {
    vi.useFakeTimers();
    askMethods(() => telegramOk([]));

    const pending = failure(
      ask({
        text: 'Deploy now?',
        choices: 'Approve, Reject',
        chatId: '42',
        timeoutMinutes: 1,
      }),
    );
    await vi.advanceTimersByTimeAsync(60_000);
    const error = await pending;

    expect(error.message).toMatch(/1분 동안 답이 없었습니다/);
    expectNoToken(error);
    expect(callsTo('getUpdates').length).toBeGreaterThan(1);
    expect(callsTo('editMessageReplyMarkup').map(bodyOf)).toEqual([
      {
        chat_id: '42',
        message_id: 900,
        reply_markup: { inline_keyboard: [] },
      },
    ]);
  });

  it('waits until response arrives after clearing timeout', async () => {
    vi.useFakeTimers();
    let polls = 0;
    askMethods(() => {
      polls += 1;
      return telegramOk(polls === 200 ? [press(1, 0)] : []);
    });

    const pending = ask({
      text: 'Deploy now?',
      choices: 'Approve',
      chatId: '42',
    });
    await vi.advanceTimersByTimeAsync(199 * 2000);

    await expect(pending).resolves.toMatchObject({ answer: 'Approve' });
  });

  it('immediately stops polling and throws cancellation error when interrupted', async () => {
    const gate = deferred<Response>();
    askMethods(() => gate.promise);
    const state = await askStart({
      text: 'Deploy now?',
      choices: 'Approve',
      chatId: '42',
    });
    const controller = new AbortController();

    const pending = failure(
      askPoll(state, RECEIVER, contextOf(controller.signal)),
    );
    await settle();
    expect(callsTo('getUpdates')).toHaveLength(1);
    controller.abort();

    expect(await pending).toBe(controller.signal.reason);
    // When sharing a request, do not pass the caller's signal, so the request continues for other callers.
    expect(callsTo('getUpdates')[0]?.init.signal?.aborted).toBe(false);
    gate.resolve(telegramOk([]));
  });

  it('retries fetching instead of stopping after brief failure', async () => {
    vi.useFakeTimers();
    let polls = 0;
    askMethods(() => {
      polls += 1;
      if (polls === 1) throw new TypeError(`fetch failed: ${API}/getUpdates`);
      if (polls === 2) return telegramError(502, 'Bad Gateway');
      return telegramOk([press(1, 0)]);
    });

    const pending = ask({
      text: 'Deploy now?',
      choices: 'Approve',
      chatId: '42',
    });
    await vi.advanceTimersByTimeAsync(4000);

    await expect(pending).resolves.toMatchObject({ answer: 'Approve' });
  });

  it('throws reason when Telegram rejects fetch', async () => {
    askMethods(() => telegramError(401, `Unauthorized: bot${TOKEN}`));

    const error = await failure(
      ask({ text: 'Deploy now?', choices: 'Approve', chatId: '42' }),
    );

    expect(error.message).toContain('getUpdates');
    expect(error.message).toContain('401');
    expectNoToken(error);
  });
});

describe('new-messages data source', () => {
  it('calls getUpdates in hub, does not pass ctx.signal to shared requests', async () => {
    stubFetch(() => telegramOk([]));
    const ctx = contextOf();

    const items = await list({}, RECEIVER, ctx);

    expect(items).toEqual([]);
    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe(`${API}/getUpdates`);
    expect(calls[0]?.init.method).toBe('POST');
    expect(bodyOf(calls[0])).toEqual({
      timeout: 0,
      limit: 100,
      allowed_updates: UPDATE_TYPES,
    });
    expect(calls[0]?.init.signal).not.toBe(ctx.signal);
  });

  it('converts text message into item', async () => {
    stubFetch(() =>
      telegramOk([
        update(1001, textMessage('Has deployment finished?', { id: 31 })),
      ]),
    );

    const items = await list();

    expect(items).toEqual([
      {
        id: '1001',
        title: 'Has deployment finished?',
        data: {
          text: 'Has deployment finished?',
          chatId: '42',
          from: 'minsu',
          date: '2026-12-13T00:00:00.000Z',
          messageId: '31',
          fromId: '7',
        },
      },
    ]);
    expect(JSON.stringify(items)).not.toContain(TOKEN);
  });

  it('uses first_name if no username provided for sender', async () => {
    stubFetch(() =>
      telegramOk([
        update(
          1,
          textMessage('Hello', {
            from: { id: 7, is_bot: false, first_name: 'Minsu' },
          }),
        ),
      ]),
    );

    const items = await listItems();

    expect(items[0]?.data['from']).toBe('Minsu');
  });

  it('skips updates with no text, photo, or document and non-message updates', async () => {
    stubFetch(() =>
      telegramOk([
        update(1, undefined),
        update(2, bareMessage({ sticker: { file_id: 'sticker' } })),
        update(3, bareMessage({ photo: [] })),
        { update_id: 4, edited_message: textMessage('Edited text') },
        {
          update_id: 5,
          callback_query: { id: 'cb', from: MINSU, data: 'x' },
        },
        update(6, textMessage('Kept text')),
      ]),
    );

    expect(idsOf(await list())).toEqual(['6']);
  });

  it('returns the photo as the largest file ID and creates the document as an item with the file name', async () => {
    stubFetch(() =>
      telegramOk([
        update(
          1,
          bareMessage(
            {
              photo: [
                { file_id: 'small', width: 90, height: 60 },
                { file_id: 'large', width: 1280, height: 853 },
                { file_id: 'medium', width: 320, height: 213 },
              ],
            },
            { id: 41 },
          ),
        ),
        update(
          2,
          bareMessage(
            {
              document: { file_id: 'doc-1', file_name: 'build.log' },
              caption: 'Build log\nSecond line',
            },
            { id: 42 },
          ),
        ),
        update(
          3,
          bareMessage({ document: { file_id: 'doc-2', file_name: 'a.zip' } }),
        ),
        update(4, bareMessage({ document: { file_id: 'doc-3' } })),
      ]),
    );

    const items = await listItems();

    expect(items[0]).toEqual({
      id: '1',
      title: '[사진]',
      data: {
        text: '',
        chatId: '42',
        from: 'minsu',
        date: '2026-12-13T00:00:00.000Z',
        messageId: '41',
        fromId: '7',
        fileId: 'large',
        fileType: 'photo',
      },
    });
    expect(items[1]).toEqual({
      id: '2',
      title: 'Build log',
      data: {
        text: 'Build log\nSecond line',
        chatId: '42',
        from: 'minsu',
        date: '2026-12-13T00:00:00.000Z',
        messageId: '42',
        fromId: '7',
        fileId: 'doc-1',
        fileName: 'build.log',
        fileType: 'document',
      },
    });
    expect(items[2]?.title).toBe('[문서] a.zip');
    expect(items[3]?.title).toBe('[문서]');
    expect(items[3]?.data).not.toHaveProperty('fileName');
  });

  it('extracts the command and its text after removing / and @botname into the data', async () => {
    stubFetch(() =>
      telegramOk([
        update(1, textMessage('/review 123')),
        update(2, textMessage('/review@yes_chef_bot  456 quickly\nplease')),
        update(3, textMessage('/status')),
        update(4, textMessage('plain text')),
      ]),
    );

    const items = await listItems();

    expect(items.map(({ data }) => [data['command'], data['args']])).toEqual([
      ['review', '123'],
      ['review', '456 quickly\nplease'],
      ['status', ''],
      [undefined, undefined],
    ]);
    expect(items[3]?.data).not.toHaveProperty('command');
  });

  it.each(['review', '/review', ' /Review '])(
    'when the command is %j, returns only that command message',
    async (command) => {
      stubFetch(() =>
        telegramOk([
          update(1, textMessage('/review 123')),
          update(2, textMessage('/review@yes_chef_bot 456')),
          update(3, textMessage('/reviewer 789')),
          update(4, textMessage('review 123')),
          update(5, textMessage('/status')),
          update(
            6,
            bareMessage({
              photo: [{ file_id: 'p', width: 1, height: 1 }],
              caption: '/review photo',
            }),
          ),
        ]),
      );

      expect(idsOf(await list({ command }))).toEqual(['1', '2', '6']);
    },
  );

  it('throws an error if invalid characters are present in the command', async () => {
    const error = await failure(list({ command: 're view' }));

    expect(error.message).toMatch(/명령/);
    expect(calls).toEqual([]);
  });

  it('when chat is set in configuration, returns only the message from that chat', async () => {
    stubFetch(() =>
      telegramOk([
        update(1, textMessage('Here', { chat: 42 })),
        update(2, textMessage('There', { chat: -100555 })),
        update(3, textMessage('There again', { chat: -100555 })),
      ]),
    );

    expect(idsOf(await list({ chatId: '-100555' }))).toEqual(['2', '3']);
  });

  it('when the chat in configuration is an empty string, returns messages from all chats', async () => {
    stubFetch(() =>
      telegramOk([
        update(1, textMessage('Here', { chat: 42 })),
        update(2, textMessage('There', { chat: -100555 })),
      ]),
    );

    expect(idsOf(await list({ chatId: '' }))).toEqual(['1', '2']);
  });

  it('sets the title to the first line and truncates to 80 characters with an ellipsis if longer', async () => {
    const long = '가'.repeat(120);
    const exact = '나'.repeat(80);
    stubFetch(() =>
      telegramOk([
        update(1, textMessage('First line\nSecond line')),
        update(2, textMessage(long)),
        update(3, textMessage(exact)),
        update(4, textMessage(`\n\n  After the blank line  \nEnd`)),
      ]),
    );

    const items = await listItems();

    expect(items[0]?.title).toBe('First line');
    expect(items[0]?.data['text']).toBe('First line\nSecond line');
    expect(items[1]?.title).toBe(`${'가'.repeat(79)}…`);
    expect(items[2]?.title).toBe(exact);
    expect(items[3]?.title).toBe('After the blank line');
  });

  it('does not split emojis in half', async () => {
    stubFetch(() => telegramOk([update(1, textMessage('😀'.repeat(100)))]));

    const items = await listItems();

    expect(items[0]?.title).toBe(`${'😀'.repeat(79)}…`);
  });

  it('throws a new error with missing address (token) if request cannot be sent', async () => {
    stubFetch(() => {
      throw new TypeError(`fetch failed: ${API}/getUpdates`);
    });

    const error = await failure(list());

    expect(error.message).toContain('getUpdates');
    expect(error.cause).toBeUndefined();
    expectNoToken(error);
  });

  it('stops execution and throws the interruption error directly without sending a request', async () => {
    const controller = new AbortController();
    controller.abort();

    const error = await failure(
      list({}, RECEIVER, contextOf(controller.signal)),
    );

    expect(error).toBe(controller.signal.reason);
    expect(calls).toEqual([]);
  });

  it('returns error if token is missing from plugin profile', async () => {
    const error = await failure(list({}, { chatId: '42', allowedUsers: '7' }));

    expect(error.message).toMatch(/토큰/);
    expect(calls).toEqual([]);
  });
});
