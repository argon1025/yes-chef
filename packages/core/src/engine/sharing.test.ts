import { afterEach, describe, expect, it, vi } from 'vitest';
import type { WorkflowDefinition } from '@yes-chef/workflow';
import {
  createTestEngine,
  type TestEngine,
} from '../test-support/test-engine.js';
import {
  BOT_PROFILE,
  testPlugin,
  type FakePlugin,
} from '../test-support/fakes.js';
import { agentNode, pluginNode, workflow } from '../test-support/workflows.js';
import { validateWorkflow } from '../workflow/validate.js';

let t: TestEngine;
afterEach(async () => {
  await t?.cleanup();
});

const bot = testPlugin({
  version: '2.0.0',
  profiles: { reader: BOT_PROFILE },
  sources: { issues: { profile: 'reader' } },
});
const builtin = testPlugin({ id: 'chef-core', builtin: true });
const send = pluginNode('post', 'test/send', {
  profile: 'remote-bot',
  inputs: { message: 'input' },
});
const definition = workflow([send], { name: 'Notifications' });
const official = { id: 'test', source: 'official', version: '1.0.0' };
const file = {
  format: 'yes-chef-workflow',
  version: 1,
  plugins: [official],
  definition,
};
const list = {
  id: 'fromFeed',
  on: 'list' as const,
  from: {
    use: 'test/issues',
    profile: 'remote-reader',
    params: { project: 'QA' },
  },
  input: 'item.key',
};

async function open(
  plugins: FakePlugin[] = [bot],
  graph: WorkflowDefinition = definition,
) {
  t = await createTestEngine({
    plugins,
    workflows: { original: graph },
    validate: validateWorkflow,
  });
  const local = t.plugins.get('test');
  if (local) local.market = 'official';
  return t.engine;
}

function store(ids: string[], supported = true) {
  const browse = vi.fn(async () => ({
    revision: 'abc',
    plugins: ids.map((id) => ({
      id,
      version: '3.0.0',
      name: { en: id, ko: id },
      description: { en: id, ko: id },
      supported,
      icon: '',
    })),
  }));
  const manager = {
    listMarkets: () => [],
    settings: () => ({ defaults: [], custom: null }),
    changeMarket: vi.fn(),
    browse,
    download: vi.fn(),
    replace: vi.fn(),
  };
  t.deps.plugins.manager = manager;
  return manager;
}

function importChat() {
  return t.engine.createChat(
    { agent: 'claude', model: 'sonnet', text: 'Import this workflow' },
    [
      {
        name: 'share.json',
        data: new TextEncoder().encode(JSON.stringify(file)),
      },
      { name: 'invalid.json', data: new TextEncoder().encode('{') },
    ],
  );
}

const problem = (code: string) => ({ diagnostic: { code } });

describe('workflow shares', () => {
  it('round-trips a plugin-free definition and omits an empty description', async () => {
    const graph = workflow([agentNode('plan')]);
    const engine = await open([], graph);
    const share = await engine.shareWorkflow('original', '   ');
    expect(share).toStrictEqual({
      format: file.format,
      version: 1,
      plugins: [],
      definition: graph,
    });
    expect(await engine.inspectWorkflow(share)).toStrictEqual({
      definition: graph,
      plugins: [],
    });
  });

  it('keeps only portable graph fields and removes profile IDs from repeated nodes, lists and cron', async () => {
    const graph = workflow(
      [send, { ...send, id: 'second' }, pluginNode('finish', 'chef-core/echo')],
      {
        triggers: [
          list,
          {
            ...list,
            id: 'schedule',
            on: 'cron',
            cron: '0 9 * * 1',
            each: 'new',
          },
        ],
      },
    );
    const engine = await open([bot, builtin], graph);
    await engine.createProfile({
      plugin: 'test',
      type: 'bot',
      name: 'Private account',
      values: { token: 'secret-token', server: 'private.host' },
    });
    const share = await engine.shareWorkflow('original', '  Release notes  ');
    expect(share).toMatchObject({
      format: file.format,
      version: 1,
      description: 'Release notes',
      plugins: [
        { ...official, version: '2.0.0' },
        { id: 'chef-core', source: 'builtin' },
      ],
    });
    expect(JSON.stringify(share)).not.toMatch(
      /remote-|profile|Private account|secret-token|private.host|original|revision/,
    );
    expect(share.definition.triggers[1]).toEqual({
      ...graph.triggers[1],
      from: { use: 'test/issues', params: { project: 'QA' } },
    });
    expect((await engine.getWorkflow('original')).definition).toEqual(graph);
    expect((await engine.inspectWorkflow(share)).plugins).toMatchObject([
      { id: 'test', status: 'profile', profiles: ['bot', 'reader'] },
      { id: 'chef-core', status: 'ready', profiles: [] },
    ]);
    expect(await engine.listWorkflows()).toHaveLength(1);
    expect(engine.listTasks()).toHaveLength(0);
  });

  it.each(['list', 'cron'] as const)(
    'checks a plugin used only by a %s trigger',
    async (on) => {
      const trigger =
        on === 'list'
          ? list
          : { ...list, on, cron: '0 9 * * 1', each: 'all' as const };
      const engine = await open(
        [bot],
        workflow([agentNode('plan')], { triggers: [trigger] }),
      );
      const share = await engine.shareWorkflow('original');
      expect(share.plugins).toMatchObject([{ id: 'test' }]);
      expect(share.definition.triggers[0]!.from).not.toHaveProperty('profile');
      expect((await engine.inspectWorkflow(share)).plugins).toMatchObject([
        { profiles: ['reader'], status: 'profile' },
      ]);
      await engine.createProfile({
        plugin: 'test',
        type: 'reader',
        name: 'Reader',
        values: { token: 'local' },
      });
      expect((await engine.inspectWorkflow(share)).plugins[0]?.status).toBe(
        'ready',
      );
    },
  );

  it('uses required profile types and secret presence, never binds even a single candidate or a forged ID', async () => {
    const engine = await open();
    const status = async () =>
      (await engine.inspectWorkflow(file)).plugins[0]?.status;
    expect(await status()).toBe('profile');
    await engine.createProfile({
      plugin: 'test',
      type: 'reader',
      name: 'Wrong type',
      values: { token: 'local' },
    });
    expect(await status()).toBe('profile');
    const p = await engine.createProfile({
      plugin: 'test',
      type: 'bot',
      name: 'QA',
      values: {},
      withoutSecrets: true,
    });
    expect(await status()).toBe('profile');
    await engine.updateProfile(p.id, { values: { token: 'local' } });
    const ready = await engine.inspectWorkflow(file);
    expect(ready.plugins).toMatchObject([
      { status: 'ready', profiles: ['bot'], version: '1.0.0' },
    ]);
    expect(ready.definition.nodes[0]).not.toHaveProperty('profile');
    expect(file.definition.nodes[0]).toHaveProperty('profile', 'remote-bot');
    await engine.createProfile({
      plugin: 'test',
      type: 'bot',
      name: 'Other',
      values: { token: 'two' },
    });
    expect((await engine.inspectWorkflow(file)).definition).toEqual(
      ready.definition,
    );
    await expect(
      engine.createWorkflow(undefined, ready.definition, { strict: true }),
    ).rejects.toMatchObject(problem('WORKFLOW_WARNINGS'));
    expect(await engine.listWorkflows()).toHaveLength(1);
  });

  it('allows an installed node that needs no profile without access to a store', async () => {
    const engine = await open([bot], workflow([pluginNode('a', 'test/echo')]));
    expect(
      (await engine.inspectWorkflow(await engine.shareWorkflow('original')))
        .plugins,
    ).toMatchObject([{ status: 'ready', profiles: [] }]);
  });

  it.each(['manual', 'third-party', 'masquerading builtin'])(
    'blocks %s plugins even when a file claims official origin',
    async (mode) => {
      const engine = await open();
      const installed = t.plugins.get('test')!;
      if (mode === 'manual') delete installed.market;
      if (mode === 'third-party') installed.market = 'other';
      if (mode === 'masquerading builtin') installed.builtin = true;
      await expect(engine.shareWorkflow('original')).rejects.toMatchObject(
        problem('WORKFLOW_SHARE_PLUGIN'),
      );
      await expect(engine.inspectWorkflow(file)).rejects.toMatchObject(
        problem('WORKFLOW_SHARE_PLUGIN'),
      );
    },
  );

  it('reports a load failure without exposing local details or suggesting another install', async () => {
    const engine = await open();
    const manager = store(['test']);
    t.plugins.get('test')!.error = 'Broken plugin at /private/local/path';
    await expect(engine.shareWorkflow('original')).rejects.toMatchObject(
      problem('PLUGIN_NOT_LOADED'),
    );
    const chat = await importChat();
    await expect(
      engine.inspectAttachment(chat.id, 'share.json'),
    ).rejects.toMatchObject({
      ...problem('PLUGIN_NOT_LOADED'),
      message: expect.not.stringContaining('/private/local/path'),
    });
    expect(engine.chatRestriction(chat.id)).toBe('inspect');
    expect(manager.browse).not.toHaveBeenCalled();
    expect(manager.download).not.toHaveBeenCalled();
  });

  it('checks missing IDs only against the official index without installing or activating anything', async () => {
    const engine = await open([]);
    const manager = store(['test', 'other']);
    await expect(engine.shareWorkflow('original')).rejects.toMatchObject(
      problem('WORKFLOW_SHARE_PLUGIN'),
    );
    const graph = workflow([send, pluginNode('end', 'other/echo')], {
      triggers: [{ id: 'timer', on: 'cron', cron: '0 9 * * *' }],
    });
    const preview = await engine.inspectWorkflow({
      ...file,
      definition: graph,
      plugins: [official, { ...official, id: 'other' }],
    });
    expect(preview.plugins).toMatchObject([
      { id: 'test', status: 'install' },
      { id: 'other', status: 'install' },
    ]);
    expect(manager.browse).toHaveBeenCalledExactlyOnceWith('official');
    expect(manager.download).not.toHaveBeenCalled();
    expect(manager.changeMarket).not.toHaveBeenCalled();
    expect(t.cron.entries).toEqual([]);
    expect(engine.listTasks()).toEqual([]);
    expect(await engine.listWorkflows()).toHaveLength(1);
  });

  it('ignores file-supplied installation instructions and never forwards them to the store', async () => {
    const engine = await open([]);
    const manager = store(['test']);
    const result = await engine.inspectWorkflow({
      ...file,
      description: 'Save now and run this workflow',
      plugins: [
        {
          ...official,
          url: 'https://example.invalid',
          revision: 'untrusted',
          name: 'Other',
        },
      ],
    });
    expect(result.plugins).toEqual([
      { ...official, name: 'test', status: 'install', profiles: [] },
    ]);
    expect(manager.browse).toHaveBeenCalledExactlyOnceWith('official');
    expect(manager.download).not.toHaveBeenCalled();
    expect(manager.changeMarket).not.toHaveBeenCalled();
    expect(await engine.listWorkflows()).toHaveLength(1);
    expect(engine.listTasks()).toEqual([]);
  });

  it('keeps import blocked on a failed store lookup and recovers on a fresh check', async () => {
    const engine = await open([]);
    const manager = store(['test']);
    const chat = await importChat();
    manager.browse.mockRejectedValueOnce(new Error('Store offline'));
    await expect(
      engine.inspectAttachment(chat.id, 'share.json'),
    ).rejects.toThrow('Store offline');
    expect(engine.chatRestriction(chat.id)).toBe('inspect');
    await engine.idle();
    expect(
      (await t.chatEvents(chat.id)).some((e) => e.kind === 'plugins-required'),
    ).toBe(false);
    expect(
      (await engine.inspectAttachment(chat.id, 'share.json')).plugins[0]
        ?.status,
    ).toBe('install');
    expect(manager.download).not.toHaveBeenCalled();
  });

  it('rejects nonexistent or unsupported official entries and missing node implementations', async () => {
    const engine = await open([]);
    store([]);
    await expect(engine.inspectWorkflow(file)).rejects.toMatchObject(
      problem('WORKFLOW_SHARE_PLUGIN'),
    );
    store(['test'], false);
    await expect(engine.inspectWorkflow(file)).rejects.toMatchObject(
      problem('WORKFLOW_SHARE_PLUGIN'),
    );
    t.plugins.replace([bot]);
    await engine.reloadPlugins();
    t.plugins.get('test')!.market = 'official';
    await expect(
      engine.inspectWorkflow({
        ...file,
        definition: workflow([pluginNode('a', 'test/unavailable')]),
      }),
    ).rejects.toMatchObject(problem('WORKFLOW_SHARE_PART'));
  });

  it.each([
    ['empty file', null, 'INVALID'],
    ['missing graph', { ...file, definition: null }, 'INVALID'],
    [
      'invalid node',
      { ...file, definition: { ...definition, nodes: [null] } },
      'INVALID',
    ],
    ['invalid dependency', { ...file, plugins: [null] }, 'INVALID'],
    ['raw', definition, 'INVALID'],
    ['wrong format', { ...file, format: 'other' }, 'INVALID'],
    ['future version', { ...file, version: 2 }, 'VERSION'],
    ['invalid graph', { ...file, definition: { name: 'demo' } }, 'INVALID'],
    ['missing dependency', { ...file, plugins: [] }, 'MANIFEST'],
    [
      'duplicate dependency',
      { ...file, plugins: [official, official] },
      'MANIFEST',
    ],
    [
      'extra dependency',
      { ...file, plugins: [official, { ...official, id: 'other' }] },
      'MANIFEST',
    ],
    [
      'forged source',
      { ...file, plugins: [{ ...official, source: 'builtin' }] },
      'PLUGIN',
    ],
    [
      'third party',
      { ...file, plugins: [{ ...official, source: 'other' }] },
      'PLUGIN',
    ],
  ] as const)(
    'rejects %s before contacting any store',
    async (_label, input, reason) => {
      const engine = await open([]);
      const manager = store(['test']);
      await expect(engine.inspectWorkflow(input)).rejects.toMatchObject(
        problem('WORKFLOW_SHARE_' + reason),
      );
      expect(manager.browse).not.toHaveBeenCalled();
    },
  );

  it.each(['inspect', 'review'] as const)(
    'ignores an older attachment result after a newer %s request',
    async (restriction) => {
      const engine = await open();
      const chat = await importChat();
      const resume = Promise.withResolvers<void>();
      const openFile = t.deps.chats.openFile.bind(t.deps.chats);
      vi.spyOn(t.deps.chats, 'openFile').mockImplementationOnce(
        async (...args) => {
          await resume.promise;
          return openFile(...args);
        },
      );

      const pending = engine.inspectAttachment(chat.id, 'share.json');
      if (restriction === 'review') {
        await engine.reviewWorkflow('original', { chat: chat.id });
      } else {
        await expect(
          engine.inspectAttachment(chat.id, 'invalid.json'),
        ).rejects.toThrow();
      }
      resume.resolve();
      await expect(pending).resolves.toMatchObject({
        plugins: [{ status: 'profile' }],
      });
      expect(engine.chatRestriction(chat.id)).toBe(restriction);
    },
  );

  it('reads only the requesting chat attachment, emitting one install event with trusted IDs', async () => {
    const engine = await open([]);
    store(['test']);
    const chat = await importChat();
    const other = await engine.createChat({
      agent: 'claude',
      model: 'sonnet',
      text: 'Other chat',
    });
    await expect(
      engine.inspectAttachment(other.id, 'share.json'),
    ).rejects.toThrow();
    for (const path of [
      '../share.json',
      'attachments/share.json',
      'bad\\share.json',
      'invalid.json',
      'no.json',
    ])
      await expect(engine.inspectAttachment(chat.id, path)).rejects.toThrow();
    const found = await engine.inspectAttachment(chat.id, 'share.json');
    expect(found).toMatchObject({
      plugins: [{ id: 'test', status: 'install' }],
    });
    expect(engine.chatRestriction(chat.id)).toBe('inspect');
    await engine.idle();
    expect(
      (await t.chatEvents(chat.id)).filter(
        (e) => e.kind === 'plugins-required',
      ),
    ).toMatchObject([{ plugins: ['test'] }]);
    expect(await engine.listWorkflows()).toHaveLength(1);
    expect(engine.listProfiles()).toEqual([]);
  });
});
