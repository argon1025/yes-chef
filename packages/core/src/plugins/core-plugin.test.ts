/**
 * Inspects the core plugin included in the app
 * (`packages/core/plugins/chef-core`).
 */
import {
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rm,
  symlink,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { validateValue } from '../json-schema.js';
import { createTestEngine } from '../test-support/test-engine.js';
import { pluginNode, workflow } from '../test-support/workflows.js';
import { validateWorkflow } from '../workflow/validate.js';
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
  vi.useRealTimers();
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
  });

  it('registers the bundled nodes and data sources', () => {
    expect(Object.keys(repo.get(CORE_PLUGIN_ID)?.nodes ?? {})).toEqual([
      'notify',
      'set-title',
      'wait',
      'write-file',
    ]);
    expect(Object.keys(repo.get(CORE_PLUGIN_ID)?.sources ?? {})).toEqual([
      'files',
    ]);
    expect(repo.node('chef-core/write-file')?.def.input).toMatchObject({
      properties: { content: { type: 'string', 'x-multiline': true } },
    });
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

describe('chef-core/wait', () => {
  it('accepts exactly one duration or timestamp and validates the unit', () => {
    const { input, execute } = repo.node('chef-core/wait')!.def;
    for (const values of [
      {},
      { duration: 0 },
      { duration: 1.5 },
      { duration: 1, unit: 'weeks' },
      { duration: 2, until: '2027-01-01T09:30' },
      { until: '2027-01-01T09:30', unit: 'minutes' },
    ]) {
      expect(validateValue(input!, values)).not.toEqual([]);
    }
    for (const until of ['tomorrow', '2027-02-29T10:00', '2027-01-01T24:60']) {
      expect(() => execute({ input: { until } }, contextOf())).toThrow(
        /valid ISO/,
      );
    }
    expect(
      execute({ input: { until: '2027-01-01T09:30+09:00' } }, contextOf()),
    ).toEqual({ until: '2027-01-01T00:30:00.000Z' });
    expect(
      execute({ input: { until: '2027-01-01T09:30' } }, contextOf()),
    ).toEqual({ until: new Date(2027, 0, 1, 9, 30).toISOString() });
  });

  it('keeps the original deadline across restart and only continues after resume', async () => {
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
    vi.setSystemTime(new Date('2027-01-01T00:00Z'));
    const w = workflow([
      pluginNode('pause', 'chef-core/wait', {
        inputs: { duration: { value: 2 }, unit: { value: 'minutes' } },
      }),
      pluginNode('title', 'chef-core/set-title', {
        inputs: { title: { value: 'Ready' } },
      }),
    ]);
    let t = await createTestEngine({
      plugins: repo.list(),
      workflows: { w },
      validate: validateWorkflow,
    });
    try {
      expect((await t.engine.validateWorkflow(w)).errors).toEqual([]);
      const { id } = await t.engine.createTask('w', {
        trigger: 'manual',
        input: 'Start',
      });
      await t.engine.idle();
      await vi.advanceTimersByTimeAsync(1000);
      await t.engine.idle();
      expect(t.task(id)).toMatchObject({
        status: 'running',
        current: { state: { until: '2027-01-01T00:02:00.000Z' } },
      });
      t = await t.restart();
      await vi.advanceTimersByTimeAsync(120_000);
      expect(t.task(id).status).toBe('stopped');
      await t.engine.resume(id);
      await vi.advanceTimersByTimeAsync(0);
      await t.engine.idle();
      expect(t.task(id)).toMatchObject({ status: 'finished', title: 'Ready' });
      expect(t.tasks.runs(id)[0]?.result).toBeUndefined();
      expect(t.adapter.runs).toHaveLength(0);
    } finally {
      await t.cleanup();
    }
  });
});

describe('chef-core/write-file', () => {
  const save = (
    filename: string,
    content: string,
    overwrite = false,
    signal = new AbortController().signal,
  ) => {
    const task = { id: 't', workflow: 'w', workspace: root };
    return repo
      .node('chef-core/write-file')!
      .def.execute(
        { input: { filename, content, overwrite } },
        { ...contextOf(), task, signal },
      );
  };

  it('creates UTF-8 files exclusively and only replaces them on request', async () => {
    const file = path.join(root, 'report.md');
    const result = await Promise.allSettled([
      save('report.md', 'first'),
      save('report.md', 'other'),
    ]);
    expect(result.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect(result.filter((r) => r.status === 'rejected')).toHaveLength(1);
    expect(['first', 'other']).toContain(await readFile(file, 'utf8'));
    const text = '# Summary\n€\n';
    expect(await save('report.md', text, true)).toEqual({
      name: 'report.md',
      path: file,
      size: Buffer.byteLength(text),
    });
    await expect(save('report.md', 'again')).rejects.toMatchObject({
      code: 'EEXIST',
    });
    expect(await readFile(file, 'utf8')).toBe(text);
    expect(await readdir(root)).toEqual(['report.md']);
  });

  it('rejects paths, symlinks and cancelled writes without changing files', async () => {
    for (const filename of [
      '..',
      '.',
      ' ',
      '../other',
      'nested/file',
      'C:\\temp\\test',
      '/report.md',
    ]) {
      await expect(save(filename, 'x', true)).rejects.toThrow(/file name/);
    }
    const target = path.join(root, 'target');
    await writeFile(target, 'original');
    await symlink(target, path.join(root, 'link'));
    await expect(save('link', 'x', true)).rejects.toThrow(/regular files/);
    await expect(
      save('target', 'x', true, AbortSignal.abort()),
    ).rejects.toThrow();
    expect(await readFile(target, 'utf8')).toBe('original');
    expect((await readdir(root)).sort()).toEqual(['link', 'target']);
  });
});

describe('chef-core/files', () => {
  it('lists metadata in relative path order and ignores hidden and linked entries', async () => {
    const source = repo.source('chef-core/files')!.def;
    const sub = path.join(root, 'sub');
    await mkdir(sub);
    await mkdir(path.join(root, '.hidden'));
    await writeFile(path.join(root, '.hidden', 'file.md'), 'hidden');
    await writeFile(path.join(root, '.hidden.md'), 'hidden');
    await writeFile(path.join(root, 'other.txt'), 'other');
    await writeFile(path.join(root, 'file.MD'), 'text');
    await writeFile(path.join(sub, 'file.MD'), 'nested');
    await symlink(sub, path.join(root, 'alias'), 'dir');
    await symlink(path.join(root, 'other.txt'), path.join(root, 'link.md'));
    const params = { folder: root, extensions: ['.md', 'tar.gz'] };
    expect(validateValue(source.params!, params)).toEqual([]);
    const first = await source.items({ params }, contextOf());
    expect(first).toHaveLength(1);
    expect(first[0]).toMatchObject({
      id: path.join(root, 'file.MD'),
      title: 'file.MD',
      data: {
        name: 'file.MD',
        path: path.join(root, 'file.MD'),
        relativePath: 'file.MD',
        size: 4,
        modifiedAt: expect.any(String),
      },
    });
    expect(validateValue(source.output!, first[0]!.data)).toEqual([]);
    const recursive = await source.items(
      { params: { ...params, recursive: true } },
      contextOf(),
    );
    expect(recursive.map((item) => item.title)).toEqual([
      'file.MD',
      path.join('sub', 'file.MD'),
    ]);
    await writeFile(path.join(root, 'file.MD'), 'changed');
    expect((await source.items({ params }, contextOf()))[0]?.id).toBe(
      first[0]?.id,
    );
    await expect(
      source.items({ params: { folder: 'relative' } }, contextOf()),
    ).rejects.toThrow(/absolute/);
    await expect(
      source.items(
        { params: { folder: sub } },
        { ...contextOf(), signal: AbortSignal.abort() },
      ),
    ).rejects.toThrow();
  });

  it('uses a Cron baseline, then writes changed items into the workflow shared folder and retains the list on failure', async () => {
    const file = path.join(root, 'notes.md');
    await writeFile(file, 'old');
    const w = workflow(
      [
        pluginNode('save', 'chef-core/write-file', {
          inputs: {
            filename: { template: '{{$today}}-{{input.name}}' },
            content: 'input.path',
            shared: { value: true },
          },
        }),
        pluginNode('title', 'chef-core/set-title', {
          inputs: { title: 'save.name' },
        }),
      ],
      {
        input: repo.source('chef-core/files')!.def.output!,
        triggers: [
          {
            id: 'inbox',
            on: 'cron',
            cron: '* * * * *',
            each: 'new',
            from: {
              use: 'chef-core/files',
              params: { folder: root, extensions: ['md'], trackChanges: true },
            },
          },
        ],
      },
    );
    const t = await createTestEngine({
      plugins: repo.list(),
      workflows: { w },
      validate: validateWorkflow,
    });
    async function tick() {
      const start = t.stream.length;
      t.cron.fire('w/inbox');
      await vi.waitFor(() =>
        expect(
          t.stream
            .slice(start)
            .some(
              (event) =>
                event.type === 'list' && event.list.status !== 'fetching',
            ),
        ).toBe(true),
      );
      await t.engine.idle();
    }
    try {
      expect(await t.engine.validateWorkflow(w)).toMatchObject({
        errors: [],
        warnings: [],
      });
      await tick();
      expect(t.tasks.list()).toHaveLength(0);
      await writeFile(file, 'updated');
      await tick();
      await vi.waitFor(() =>
        expect(t.tasks.list()[0]?.status).toBe('finished'),
      );
      const task = t.tasks.list()[0]!;
      expect(task.title).toMatch(/^\d{4}-\d{2}-\d{2}-notes.md$/);
      const result = t.tasks.runs(task.id)[0]!.result;
      const output = path.join(t.paths.workflows, 'w', 'shared', task.title);
      expect(result).toMatchObject({ path: output, name: task.title });
      expect(await readFile(output, 'utf8')).toBe(file);
      await tick();
      expect(t.tasks.list()).toHaveLength(1);
      await rm(root, { recursive: true });
      await tick();
      expect(await t.engine.getList('w', 'inbox')).toMatchObject({
        status: 'error',
        items: [{ title: 'notes.md' }],
      });
    } finally {
      await t.cleanup();
    }
  });
});
