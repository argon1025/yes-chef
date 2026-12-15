/**
 * Inspects the core plugin included in the app
 * (`packages/core/plugins/chef-core`).
 */
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { memoryStore } from '../test-support/fakes.js';
import { translator } from './nls.js';
import { createPluginRepo, defaultBuiltinDir } from './repo.js';
import {
  CORE_PLUGIN_ID,
  PLUGIN_API_VERSION,
  type PluginContext,
  type PluginRepo,
} from './types.js';

const coreDir = path.join(defaultBuiltinDir(), CORE_PLUGIN_ID);

let root: string;
let logs: string[];
let repo: PluginRepo;

beforeEach(async () => {
  root = await mkdtemp(path.join(tmpdir(), 'yes-chef-core-plugin-'));
  logs = [];
  repo = createPluginRepo({
    builtinDir: defaultBuiltinDir(),
    userDir: path.join(root, 'plugins'),
    log: (message) => logs.push(message),
  });
  await repo.load();
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

function contextOf(
  notify: PluginContext['notify'] = async () => {},
  updateTask: PluginContext['updateTask'] = async () => {},
): PluginContext {
  return {
    signal: new AbortController().signal,
    notify,
    updateTask,
    store: memoryStore(),
  };
}

describe('returns basic plugin', () => {
  it('reads name icon and message files without error', async () => {
    const plugin = repo.get(CORE_PLUGIN_ID);

    expect(plugin).toMatchObject({
      builtin: true,
      name: '%plugin.name%',
      description: '%plugin.description%',
    });
    expect(repo.hasIcon(CORE_PLUGIN_ID)).toBe(true);
    expect((await repo.readIcon(CORE_PLUGIN_ID))?.bytes).toEqual(
      new Uint8Array(await readFile(path.join(coreDir, 'icon.svg'))),
    );
    expect(plugin?.error).toBeUndefined();
    expect(translator(plugin?.nls, 'ko')(plugin?.name ?? '')).toBe(
      '셰프의 도구',
    );
    expect(translator(plugin?.nls, 'en')(plugin?.name ?? '')).toBe(
      "Chef's Tools",
    );
    expect(logs).toEqual([]);
  });

  it('package.json follows plugin distribution conventions', async () => {
    const manifest: unknown = JSON.parse(
      await readFile(path.join(coreDir, 'package.json'), 'utf8'),
    );

    expect(manifest).toMatchObject({
      name: 'yes-chef-plugin-chef-core',
      version: expect.any(String),
      private: true,
      type: 'module',
      main: 'index.js',
      keywords: ['yes-chef-plugin'],
      yesChef: { apiVersion: PLUGIN_API_VERSION, icon: 'icon.svg' },
    });
  });

  it('releases notify node (chef-core/notify)', () => {
    const found = repo.node('chef-core/notify');

    expect(found?.def).toMatchObject({
      name: '%node.notify.name%',
      description: '%node.notify.description%',
      input: {
        type: 'object',
        properties: { title: { type: 'string' }, body: { type: 'string' } },
        required: ['title'],
      },
    });
    const nls = repo.get(CORE_PLUGIN_ID)?.nls;
    expect(translator(nls, 'ko')(found?.def.name ?? '')).toBe('알림 보내기');
    expect(translator(nls, 'en')(found?.def.name ?? '')).toBe(
      'Send notification',
    );
    // Without an output schema, the node produces no result.
    expect(found?.def.output).toBeUndefined();
    expect(Object.keys(repo.get(CORE_PLUGIN_ID)?.nodes ?? {})).toEqual([
      'notify',
      'set-title',
    ]);
  });

  it('notify node sends title and body via ctx.notify', async () => {
    const sent: unknown[] = [];
    const def = repo.node('chef-core/notify')?.def;

    const result = await def?.execute(
      { input: { title: 'Review complete', body: 'Two places need fixes' } },
      contextOf(async (notification) => {
        sent.push(notification);
      }),
    );

    expect(sent).toEqual([
      { title: 'Review complete', body: 'Two places need fixes' },
    ]);
    expect(result).toBeUndefined();
  });

  it('notify node can send title only without body', async () => {
    const sent: unknown[] = [];

    await repo.node('chef-core/notify')?.def.execute(
      { input: { title: 'Done' } },
      contextOf(async (notification) => {
        sent.push(notification);
      }),
    );

    expect(sent).toEqual([{ title: 'Done' }]);
  });

  it('throws if notification cannot be sent', async () => {
    const def = repo.node('chef-core/notify')?.def;

    await expect(
      Promise.resolve(
        def?.execute(
          { input: { title: 'Done' } },
          contextOf(async () => {
            throw new Error('Notification permission denied');
          }),
        ),
      ),
    ).rejects.toThrow('Notification permission denied');
  });

  it('releases set-title node (chef-core/set-title)', () => {
    const found = repo.node('chef-core/set-title');

    expect(found?.def).toMatchObject({
      name: '%node.set-title.name%',
      description: '%node.set-title.description%',
      input: {
        type: 'object',
        properties: { title: { type: 'string' } },
        required: ['title'],
      },
    });
    const nls = repo.get(CORE_PLUGIN_ID)?.nls;
    const ko = translator(nls, 'ko');
    const en = translator(nls, 'en');
    expect(ko(found?.def.name ?? '')).toBe('작업 제목 변경');
    expect(ko(found?.def.description ?? '')).toBe('이 작업의 제목을 바꿉니다');
    expect(en(found?.def.name ?? '')).toBe('Set task title');
    expect(en(found?.def.description ?? '')).toBe(
      'Changes the title of this task',
    );
    // Since it does not produce results, inserting it between agent nodes does
    // not alter the forwarding of the previous result.
    expect(found?.def.output).toBeUndefined();
  });

  it('set-title node passes title to ctx.updateTask and returns no result', async () => {
    const patches: unknown[] = [];

    const result = await repo.node('chef-core/set-title')?.def.execute(
      { input: { title: 'PROJ-123 task' } },
      contextOf(undefined, async (patch) => {
        patches.push(patch);
      }),
    );

    expect(patches).toEqual([{ title: 'PROJ-123 task' }]);
    expect(result).toBeUndefined();
  });

  it('throws if task title cannot be updated', async () => {
    const def = repo.node('chef-core/set-title')?.def;

    await expect(
      Promise.resolve(
        def?.execute(
          { input: { title: 'Done' } },
          contextOf(undefined, async () => {
            throw new Error('Task not found');
          }),
        ),
      ),
    ).rejects.toThrow('Task not found');
  });

  it('renders icon as <img> but displays color by directly setting color', async () => {
    const svg = await readFile(path.join(coreDir, 'icon.svg'), 'utf8');

    expect(svg).toMatch(/^<svg [^>]*xmlns="http:\/\/www\.w3\.org\/2000\/svg"/);
    expect(svg).not.toMatch(/currentColor/i);
  });
});
