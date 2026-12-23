import {
  mkdir,
  mkdtemp,
  readFile,
  rm,
  stat,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createChatStore } from './chat-store.js';
import type { ChatRecord } from '../records.js';

let home: string;
/** `{data folder}/chats` */
let chatsDir: string;

beforeEach(async () => {
  home = await mkdtemp(join(tmpdir(), 'yes-chef-chats-'));
  chatsDir = join(home, 'chats');
});

afterEach(async () => {
  await rm(home, { recursive: true, force: true });
});

function open(now?: () => Date) {
  return createChatStore({ dir: chatsDir, now });
}

/** Reads from a new store as if the app were just restarted. */
async function reopen() {
  const store = open();
  await store.load();
  return store;
}

function chat(id: string, patch: Partial<ChatRecord> = {}): ChatRecord {
  return {
    id,
    title: `Conversation ${id}`,
    agent: 'claude',
    model: 'sonnet',
    status: 'idle',
    createdAt: '2026-12-11T00:00:00.000Z',
    updatedAt: '2026-12-11T00:00:00.000Z',
    ...patch,
  };
}

const chatDir = (id: string) => join(chatsDir, id);
const chatFile = (id: string) => join(chatDir(id), 'chat.json');
const eventsFile = (id: string) => join(chatDir(id), 'events.jsonl');

async function readJson(file: string): Promise<unknown> {
  return JSON.parse(await readFile(file, 'utf8'));
}

describe('load', () => {
  it('keeps chat folder absent when no conversation exists', async () => {
    const store = await reopen();
    expect(store.list()).toEqual([]);
    expect(store.skipped).toEqual([]);
  });

  it('reads chat.json from each conversation folder and fills ID with the folder name', async () => {
    await mkdir(chatDir('chat_b'), { recursive: true });
    await writeFile(
      chatFile('chat_b'),
      JSON.stringify({ ...chat('x'), id: 'other' }),
    );
    const store = await reopen();
    expect(store.get('chat_b')).toEqual(
      chat('chat_b', { title: 'Conversation x' }),
    );
  });

  it('returns in creation order', async () => {
    const store = open();
    await store.load();
    await store.create(chat('chat_b', { createdAt: '2026-12-11T00:00:02Z' }));
    await store.create(chat('chat_a', { createdAt: '2026-12-11T00:00:01Z' }));
    const reopened = await reopen();
    expect(reopened.list().map((item) => item.id)).toEqual([
      'chat_a',
      'chat_b',
    ]);
  });

  it('skips unreadable folders and notifies', async () => {
    await mkdir(chatDir('chat_bad'), { recursive: true });
    await writeFile(chatFile('chat_bad'), '{');
    await mkdir(chatDir('chat_none'), { recursive: true });
    await mkdir(chatDir('chat_ok'), { recursive: true });
    await writeFile(chatFile('chat_ok'), JSON.stringify(chat('chat_ok')));
    const store = await reopen();
    expect(store.list().map((item) => item.id)).toEqual(['chat_ok']);
    expect(store.skipped).toEqual(['chat_bad', 'chat_none']);
  });
});

describe('create, save', () => {
  it('creates conversation and workspace folders but does not write ID to chat.json', async () => {
    const store = open();
    await store.load();
    await store.create(chat('chat_1'));
    const stored = (await readJson(chatFile('chat_1'))) as object;
    expect(stored).not.toHaveProperty('id');
    expect({ ...stored, id: 'chat_1' }).toEqual(chat('chat_1'));
    expect(
      (await stat(join(chatDir('chat_1'), 'workspace'))).isDirectory(),
    ).toBe(true);
    expect(store.workspaceDir('chat_1')).toBe(
      join(chatDir('chat_1'), 'workspace'),
    );
  });

  it('does not create an ID when a conversation or folder name already exists', async () => {
    const store = open();
    await store.load();
    await store.create(chat('chat_1'));
    await expect(store.create(chat('chat_1'))).rejects.toThrow();
    await expect(store.create(chat('../x'))).rejects.toThrow();
  });

  it('updates memory immediately on save while keeping file unchanged', async () => {
    const store = open();
    await store.load();
    await store.create(chat('chat_1'));
    const saving = store.save(
      chat('chat_1', { status: 'running', sessionId: 's1' }),
    );
    expect(store.get('chat_1')?.status).toBe('running');
    await saving;
    expect(await readJson(chatFile('chat_1'))).toMatchObject({
      status: 'running',
      sessionId: 's1',
    });
    expect((await reopen()).get('chat_1')).toEqual(
      chat('chat_1', { status: 'running', sessionId: 's1' }),
    );
  });

  it('does not save non-existent conversations', async () => {
    const store = open();
    await store.load();
    await expect(store.save(chat('chat_x'))).rejects.toThrow();
  });
});

describe('events', () => {
  it('shows old text and unknown parts as Markdown and raw JSON without rewriting the log', async () => {
    const store = await reopen();
    await store.create(chat('chat_1'));
    const data = { type: 'card', contents: ['First', 'Second'] };
    const at = '2026-12-11T00:00:05.000Z';
    const row = {
      seq: 1,
      at,
      kind: 'text',
      parts: [{ type: 'text', text: '**Question**' }, data],
    };
    const original = JSON.stringify(row) + '\n';
    await writeFile(eventsFile('chat_1'), original);
    expect(await store.events('chat_1')).toEqual([
      {
        seq: 1,
        at,
        kind: 'text',
        text: '**Question**\n\n```json\n' + JSON.stringify(data) + '\n```',
      },
    ]);
    expect(await readFile(eventsFile('chat_1'), 'utf8')).toBe(original);
  });

  it('appends number and timestamp and reads only what follows after', async () => {
    const store = open(() => new Date('2026-12-11T00:00:05.000Z'));
    await store.load();
    await store.create(chat('chat_1'));
    const first = await store.appendEvent('chat_1', {
      kind: 'user',
      text: 'Create it',
      workflows: [{ id: 'w', name: 'Review' }],
    });
    await store.appendEvent('chat_1', {
      kind: 'text',
      text: '네',
      session: 's1',
    });
    expect(first).toEqual({
      seq: 1,
      at: '2026-12-11T00:00:05.000Z',
      kind: 'user',
      text: 'Create it',
      workflows: [{ id: 'w', name: 'Review' }],
    });
    expect((await store.events('chat_1', 1)).map((e) => e.seq)).toEqual([2]);
    expect(await store.events('chat_none')).toEqual([]);
  });

  it('after reopening appends to the next number of the last file', async () => {
    const store = open();
    await store.load();
    await store.create(chat('chat_1'));
    await store.appendEvent('chat_1', { kind: 'user', text: 'a' });
    await store.appendEvent('chat_1', { kind: 'user', text: 'b' });
    const reopened = await reopen();
    const event = await reopened.appendEvent('chat_1', {
      kind: 'human',
      action: 'interrupt',
    });
    expect(event.seq).toBe(3);
    const text = await readFile(eventsFile('chat_1'), 'utf8');
    expect(text.trim().split('\n')).toHaveLength(3);
  });
});

describe('remove', () => {
  it('removes from memory and after write completion deletes the conversation folder', async () => {
    const store = open();
    await store.load();
    await store.create(chat('chat_1'));
    void store.appendEvent('chat_1', { kind: 'user', text: 'a' });
    await store.remove('chat_1');
    expect(store.get('chat_1')).toBeUndefined();
    await expect(stat(chatDir('chat_1'))).rejects.toThrow();
    await store.flush();
    await expect(stat(chatDir('chat_1'))).rejects.toThrow();
  });

  it('on missing conversation does nothing', async () => {
    const store = open();
    await store.load();
    await expect(store.remove('chat_x')).resolves.toBeUndefined();
  });
});
