import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  FakePluginRepo,
  testPlugin,
  type FakePlugin,
} from '../test-support/fakes.js';
import {
  createTestEngine,
  type TestEngine,
} from '../test-support/test-engine.js';
import { pluginNode, workflow } from '../test-support/workflows.js';
import { validateWorkflow } from '../workflow/validate.js';

let t: TestEngine;
afterEach(async () => {
  await t.cleanup();
});

const core: FakePlugin = {
  id: 'chef-core',
  builtin: true,
  name: '셰프의 도구',
  icon: '/plugins/chef-core/icon.svg',
  nodes: {
    notify: {
      name: 'Notify',
      input: { type: 'object' },
      execute: () => undefined,
    },
  },
};

const messages = (fields: Record<string, string>) =>
  new Map(Object.entries(fields));

/** Plugin with text for name, description, and schema specified as `%key%`, storing the phrase file */
const localized: FakePlugin = {
  id: 'nls',
  name: '%plugin.name%',
  description: '%plugin.description%',
  nls: {
    base: messages({
      'plugin.name': 'Telegram',
      'plugin.description': 'Sends with a bot',
      'profile.bot.name': 'Bot',
      'profile.bot.schema.token.title': 'Token',
      'node.send.name': 'Send',
      'node.send.description': 'Sends text',
      'node.send.input.text.title': 'Text',
      'node.send.output.id.title': 'Message ID',
      'source.inbox.name': 'Inbox',
      'source.inbox.params.chat.description': 'Only this chat',
      'source.inbox.output.from.title': 'Sender',
    }),
    ko: messages({
      'plugin.name': 'Telegram',
      'plugin.description': 'Sends via a bot',
      'profile.bot.name': 'Bot',
      'profile.bot.schema.token.title': 'token',
      'node.send.name': 'Send',
      'node.send.description': 'Send text',
      'node.send.input.text.title': 'Body',
      // The property `node.send.output.id.title` writes the text from the base file.
      'source.inbox.name': 'Inbox',
      'source.inbox.params.chat.description': 'This chat only',
      'source.inbox.output.from.title': 'Sender',
    }),
  },
  profiles: {
    bot: {
      name: '%profile.bot.name%',
      schema: {
        type: 'object',
        properties: {
          token: {
            type: 'string',
            format: 'password',
            title: '%profile.bot.schema.token.title%',
          },
        },
      },
    },
  },
  nodes: {
    send: {
      name: '%node.send.name%',
      description: '%node.send.description%',
      input: {
        type: 'object',
        properties: {
          text: {
            type: 'string',
            title: '%node.send.input.text.title%',
            default: '%node.send.input.text.title%',
          },
        },
      },
      output: {
        type: 'object',
        properties: {
          id: { type: 'number', title: '%node.send.output.id.title%' },
        },
      },
      execute: () => undefined,
    },
  },
  sources: {
    inbox: {
      name: '%source.inbox.name%',
      description: '%source.inbox.missing%',
      params: {
        type: 'object',
        properties: {
          chat: {
            type: 'string',
            description: '%source.inbox.params.chat.description%',
          },
        },
      },
      output: {
        type: 'object',
        properties: {
          from: { type: 'string', title: '%source.inbox.output.from.title%' },
        },
      },
      items: () => [],
    },
  },
};

const bot = { plugin: 'test', type: 'bot', name: 'Team bot' } as const;

describe('listPlugins', () => {
  it('renders screen appearance with basic plugin first and no execution function', async () => {
    t = await createTestEngine({
      plugins: [testPlugin({ version: '1.0.0', description: 'test' }), core],
    });
    const [first, second] = t.engine.listPlugins();
    expect(first).toEqual({
      id: 'chef-core',
      name: '셰프의 도구',
      builtin: true,
      icon: true,
      profiles: [],
      nodes: [
        {
          use: 'chef-core/notify',
          name: 'notify',
          title: 'Notify',
          icon: false,
          input: { type: 'object' },
        },
      ],
      sources: [],
    });
    expect(second).toMatchObject({
      id: 'test',
      name: 'test',
      description: 'test',
      version: '1.0.0',
      builtin: false,
      icon: false,
      profiles: [
        {
          name: 'bot',
          title: 'Bot',
          schema: expect.objectContaining({ required: ['token'] }),
        },
      ],
      sources: [
        {
          use: 'test/issues',
          name: 'issues',
          title: 'Issue',
          icon: false,
          params: expect.any(Object),
          output: expect.any(Object),
        },
      ],
    });
    expect(second!.nodes.find((node) => node.use === 'test/send')).toEqual({
      use: 'test/send',
      name: 'send',
      title: 'Send',
      icon: false,
      profile: 'bot',
      input: expect.any(Object),
    });
    expect(JSON.stringify(t.engine.listPlugins())).not.toContain('execute');
  });

  it('keeps node and data source icons unchanged unless plugin icon is specified', async () => {
    t = await createTestEngine({
      plugins: [
        testPlugin({
          icon: '/plugins/test/icon.svg',
          partIcons: {
            'node:send': '/plugins/test/send.svg',
            'source:issues': '/plugins/test/issues.png',
          },
          // The plugin repository retains the definition of icons that cannot be used, so it does not display the
          // `icon`.
          nodes: { echo: { icon: '../../outside.svg' } },
        }),
      ],
    });
    const [plugin] = t.engine.listPlugins();
    expect(plugin!.icon).toBe(true);
    expect(
      Object.fromEntries(plugin!.nodes.map((node) => [node.name, node.icon])),
    ).toEqual({ echo: false, send: true, notify: false });
    expect(plugin!.sources[0]!.icon).toBe(true);
  });

  it.each([
    [
      'ko',
      {
        name: 'Telegram',
        description: 'Sends via a bot',
        profile: 'Bot',
        token: 'token',
        node: 'Send',
        nodeDescription: 'Send text',
        text: 'Body',
        id: 'Message ID',
        source: 'Inbox',
        chat: 'This chat only',
        from: 'Sender',
      },
    ],
    [
      'en',
      {
        name: 'Telegram',
        description: 'Sends with a bot',
        profile: 'Bot',
        token: 'Token',
        node: 'Send',
        nodeDescription: 'Sends text',
        text: 'Text',
        id: 'Message ID',
        source: 'Inbox',
        chat: 'Only this chat',
        from: 'Sender',
      },
    ],
  ] as const)(
    'resolves localization keys in the requested language (%s)',
    async (language, text) => {
      t = await createTestEngine({
        plugins: [localized],
        config: { language },
      });

      const [plugin] = t.engine.listPlugins(language);

      expect(plugin).toEqual({
        id: 'nls',
        name: text.name,
        description: text.description,
        builtin: false,
        icon: false,
        profiles: [
          {
            name: 'bot',
            title: text.profile,
            schema: {
              type: 'object',
              properties: {
                token: {
                  type: 'string',
                  format: 'password',
                  title: text.token,
                },
              },
            },
          },
        ],
        nodes: [
          {
            use: 'nls/send',
            name: 'send',
            title: text.node,
            description: text.nodeDescription,
            icon: false,
            input: {
              type: 'object',
              properties: {
                // Default values are not changed.
                text: {
                  type: 'string',
                  title: text.text,
                  default: '%node.send.input.text.title%',
                },
              },
            },
            output: {
              type: 'object',
              properties: { id: { type: 'number', title: text.id } },
            },
          },
        ],
        sources: [
          {
            use: 'nls/inbox',
            name: 'inbox',
            title: text.source,
            // Keys not present in any file remain unchanged.
            description: '%source.inbox.missing%',
            icon: false,
            params: {
              type: 'object',
              properties: { chat: { type: 'string', description: text.chat } },
            },
            output: {
              type: 'object',
              properties: { from: { type: 'string', title: text.from } },
            },
          },
        ],
      });
    },
  );

  it('returns response without altering repository definition, keeps execution using original definition', async () => {
    t = await createTestEngine({
      plugins: [localized],
      config: { language: 'ko' },
    });

    t.engine.listPlugins();

    const found = t.plugins.node('nls/send');
    expect(found?.def.name).toBe('%node.send.name%');
    expect(found?.def.input).toEqual(localized.nodes?.['send']?.input);
    expect(t.plugins.get('nls')?.name).toBe('%plugin.name%');
  });

  it('keeps English metadata by default across changes to the UI language', async () => {
    t = await createTestEngine({
      plugins: [localized],
      config: { language: 'ko' },
    });
    expect(t.engine.listPlugins()[0]?.description).toBe('Sends with a bot');
    expect(t.engine.listPlugins('ko')[0]?.description).toBe('Sends via a bot');

    await t.config.update({ language: 'en' });

    expect(t.engine.listPlugins()[0]?.description).toBe('Sends with a bot');
    expect(t.engine.listPlugins('ko')[0]?.description).toBe('Sends via a bot');
  });

  it('lists unloadable plugins with an error and empty lists', async () => {
    t = await createTestEngine({
      plugins: [{ id: 'broken', error: 'Could not load the module' }],
    });
    expect(t.engine.listPlugins()).toEqual([
      {
        id: 'broken',
        name: 'broken',
        builtin: false,
        icon: false,
        error: {
          code: 'PLUGIN_LOAD_FAILED',
          message: 'Could not load the module',
          params: { plugin: 'broken' },
        },
        profiles: [],
        nodes: [],
        sources: [],
      },
    ]);
  });
});

describe('reloadPlugins', () => {
  it('restores schedules after a plugin fix and removes them on a new schema error', async () => {
    const plugin = (type: string) =>
      testPlugin({
        sources: {
          issues: {
            items: () => [],
            params: { type: 'object', properties: { project: { type } } },
          },
        },
      });
    const repo = new FakePluginRepo([plugin('number')]);
    const source = workflow([pluginNode('p1', 'test/echo')], {
      triggers: [
        {
          id: 'watch',
          on: 'cron',
          cron: '0 9 * * *',
          from: { use: 'test/issues', params: { project: 'A' } },
        },
      ],
    });
    t = await createTestEngine({
      plugins: repo,
      validate: validateWorkflow,
      workflows: { w: source },
    });
    expect((await t.engine.getWorkflow('w')).errors).toMatchObject([
      { code: 'trigger-params' },
    ]);
    expect(t.cron.entries).toEqual([]);
    repo.replace([plugin('string')]);
    await t.engine.reloadPlugins();
    await t.engine.idle();
    expect((await t.engine.getWorkflow('w')).errors).toEqual([]);
    expect(t.cron.entries).toEqual([{ key: 'w/watch', cron: '0 9 * * *' }]);
    repo.replace([plugin('number')]);
    await t.engine.reloadPlugins();
    await t.engine.idle();
    expect(t.cron.entries).toEqual([]);
  });
  it('re-reads plugin folder and notifies of plugin and workflow changes', async () => {
    const repo = new FakePluginRepo([testPlugin()]);
    t = await createTestEngine({ plugins: repo });
    repo.replace([testPlugin(), core]);

    const reloaded = await t.engine.reloadPlugins();

    expect(repo.loads).toBe(1);
    expect(reloaded.map((plugin) => plugin.id)).toEqual(['chef-core', 'test']);
    expect(t.stream).toEqual([{ type: 'plugins' }, { type: 'workflows' }]);
  });

  it('validates workflow using the re-read plugin', async () => {
    const repo = new FakePluginRepo([]);
    t = await createTestEngine({
      plugins: repo,
      validate: validateWorkflow,
      workflows: { w: workflow([pluginNode('p1', 'test/echo')]) },
    });
    const before = await t.engine.getWorkflow('w');
    expect(before.warnings.map((issue) => issue.code)).toContain(
      'unknown-plugin',
    );

    repo.replace([testPlugin()]);
    await t.engine.reloadPlugins();

    const after = await t.engine.getWorkflow('w');
    expect(after.warnings.map((issue) => issue.code)).not.toContain(
      'unknown-plugin',
    );
  });
});

describe('getPluginFolder, getPluginIcon', () => {
  it('returns user plugin folder and node icon contents, using default for nodes without icons', async () => {
    t = await createTestEngine({
      plugins: [
        testPlugin({
          icon: '/plugins/test/icon.svg',
          partIcons: { 'node:send': '/plugins/test/send.png' },
        }),
      ],
    });
    expect(t.engine.getPluginFolder()).toEqual({ path: t.paths.plugins });
    const svg = {
      type: 'image/svg+xml',
      bytes: new TextEncoder().encode('/plugins/test/icon.svg'),
    };
    expect(await t.engine.getPluginIcon('test')).toEqual(svg);
    expect(
      await t.engine.getPluginIcon('test', { kind: 'node', name: 'send' }),
    ).toEqual({
      type: 'image/png',
      bytes: new TextEncoder().encode('/plugins/test/send.png'),
    });
    expect(
      await t.engine.getPluginIcon('test', { kind: 'node', name: 'echo' }),
    ).toEqual(svg);
    expect(await t.engine.getPluginIcon('nope')).toBeNull();
  });
});

describe('shows profile details button', () => {
  const button = {
    kind: 'button',
    text: 'Request',
    success: 'Completed',
    failure: 'Failed',
  } as const;
  const type = testPlugin().profiles!.bot!;
  it('returns only the button for saved profiles and excludes profile values and errors from response', async () => {
    const execute = vi.fn(async () => {
      throw new Error('secret-token');
    });
    const ping = vi.fn(async () => {});
    t = await createTestEngine({
      plugins: [
        testPlugin({
          profiles: {
            bot: {
              ...type,
              details: {
                guide: { kind: 'label', text: 'Help' },
                ping: { ...button, execute: ping },
                verify: { ...button, execute },
              },
            },
            other: { ...type },
          },
        }),
      ],
    });
    const details = t.engine
      .listPlugins()[0]!
      .profiles.find((p) => p.name === 'bot')!.details;
    expect(details).toEqual([
      { id: 'guide', kind: 'label', text: 'Help' },
      { ...button, id: 'ping' },
      { ...button, id: 'verify' },
    ]);
    const profile = await t.engine.createProfile({
      ...bot,
      values: { token: 'secret-token' },
    });
    const other = await t.engine.createProfile({
      ...bot,
      type: 'other',
      name: 'Another profile',
      values: { token: 'other' },
    });
    const run = (action: string, id = profile.id) =>
      t.engine.runProfileAction(id, action);
    for (const key of ['guide', 'echo', 'constructor', 'other']) {
      await expect(run(key)).rejects.toMatchObject({ code: 'NOT_FOUND' });
    }
    await expect(run('verify', 'missing')).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });
    await expect(run('verify', other.id)).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });
    const incomplete = await t.engine.createProfile({
      ...bot,
      name: 'Empty',
      values: {},
      withoutSecrets: true,
    });
    await expect(run('verify', incomplete.id)).rejects.toMatchObject({
      code: 'INVALID',
      diagnostic: { code: 'PROFILE_SECRET_MISSING' },
    });
    expect(execute).not.toHaveBeenCalled();
    await expect(run('verify')).rejects.toMatchObject({
      code: 'FAILED',
      diagnostic: {
        code: 'PROFILE_ACTION_FAILED',
        message: 'The plugin action failed.',
        params: { failure: button.failure },
      },
    });
    expect(execute).toHaveBeenCalledExactlyOnceWith({
      profile: { token: 'secret-token' },
      signal: expect.any(AbortSignal),
    });
    await expect(run('ping')).resolves.toEqual({ ok: true });
    expect(ping).toHaveBeenCalledTimes(1);
    expect(t.engine.listProfiles()).toEqual([profile, other, incomplete]);
  });
  it('cancels after timeout if plugin does not respond', async () => {
    let received: AbortSignal | undefined;
    t = await createTestEngine({
      plugins: [
        testPlugin({
          profiles: {
            bot: {
              ...type,
              details: {
                wait: {
                  ...button,
                  execute({ signal }) {
                    received = signal;
                    return new Promise(() => {});
                  },
                },
              },
            },
          },
        }),
      ],
    });
    const profile = await t.engine.createProfile({
      ...bot,
      values: { token: 'demo' },
    });
    vi.useFakeTimers();
    try {
      const result = expect(
        t.engine.runProfileAction(profile.id, 'wait'),
      ).rejects.toMatchObject({
        code: 'FAILED',
        diagnostic: { code: 'PROFILE_ACTION_TIMEOUT' },
      });
      await vi.advanceTimersByTimeAsync(10_000);
      await result;
      expect(received?.aborted).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('sets plugin profile', () => {
  it('keeps hidden in response even when general property turns into secret after reload, only showing name and list', async () => {
    const repo = new FakePluginRepo([
      testPlugin({
        profiles: {
          bot: {
            name: 'Bot',
            schema: {
              type: 'object',
              properties: {
                token: { type: 'string' },
                server: { type: 'string' },
              },
            },
          },
        },
      }),
    ]);
    t = await createTestEngine({ plugins: repo });
    const created = await t.engine.createProfile({
      ...bot,
      values: { token: 'old-token', server: 'localhost' },
    });
    expect(created.values.token).toBe('old-token');
    repo.replace([testPlugin()]);
    await t.engine.reloadPlugins();
    const changed = await t.engine.updateProfile(created.id, {
      name: 'Other bot',
    });
    expect(changed.values).toEqual({ server: 'localhost' });
    expect(t.engine.listProfiles()).toEqual([changed]);
    expect(JSON.stringify(t.engine.listProfiles())).not.toContain('old-token');
    expect(changed.secrets).toEqual([]);
    const saved = await t.engine.updateProfile(created.id, {
      values: { server: 'localhost' },
    });
    expect(saved.values).toEqual({ server: 'localhost' });
    expect(saved.secrets).toEqual(['token']);
    expect(t.profiles.resolve(created.id)).toEqual({
      token: 'old-token',
      server: 'localhost',
    });
  });

  it('returns without secret and notifies that plugin profile and workflow have changed', async () => {
    t = await createTestEngine();
    const created = await t.engine.createProfile({
      ...bot,
      values: { token: 's3cret-token', server: 'https://chat' },
    });

    expect(created).toEqual({
      id: 'profile_1',
      plugin: 'test',
      type: 'bot',
      name: 'Team bot',
      values: { server: 'https://chat' },
      secrets: ['token'],
      createdAt: '2026-12-11T00:00:00.000Z',
      updatedAt: '2026-12-11T00:00:00.000Z',
    });
    expect(t.engine.listProfiles()).toEqual([created]);
    expect(t.stream).toEqual([{ type: 'profiles' }, { type: 'workflows' }]);
    expect(JSON.stringify(t.stream)).not.toContain('s3cret-token');
  });

  it.each([
    ['Missing plugin', { ...bot, plugin: 'nope' }],
    ['Missing type', { ...bot, type: 'nope' }],
    ['Unreadable plugin', { ...bot, plugin: 'broken' }],
  ])('plugin profile for %s is NOT_FOUND', async (_name, request) => {
    t = await createTestEngine({
      plugins: [testPlugin(), { id: 'broken', error: 'Broken' }],
    });
    await expect(
      t.engine.createProfile({ ...request, values: { token: 'x' } }),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
    expect(t.engine.listProfiles()).toEqual([]);
  });

  it('returns INVALID with incorrect location if value does not match schema type, without including secrets', async () => {
    t = await createTestEngine();
    const rejected = t.engine.createProfile({
      ...bot,
      values: { token: 12345678, server: 3 },
    });
    await expect(rejected).rejects.toMatchObject({
      name: 'CoreError',
      code: 'INVALID',
      issues: expect.arrayContaining([
        expect.objectContaining({
          code: 'value-type',
          params: { path: ['token'], types: ['string'] },
        }),
        expect.objectContaining({
          code: 'value-type',
          params: { path: ['server'], types: ['string'] },
        }),
      ]),
    });
    const error = await rejected.catch((caught: unknown) => caught);
    expect(JSON.stringify(error)).not.toContain('12345678');
    expect(t.stream).toEqual([]);
  });

  it('returns INVALID if name is empty', async () => {
    t = await createTestEngine();
    await expect(
      t.engine.createProfile({ ...bot, name: ' ', values: { token: 'x' } }),
    ).rejects.toMatchObject({ code: 'INVALID' });
  });

  it('updates only passed values and keeps existing secret value unchanged', async () => {
    t = await createTestEngine();
    await t.engine.createProfile({ ...bot, values: { token: 'old' } });
    t.stream.length = 0;

    const updated = await t.engine.updateProfile('profile_1', {
      name: 'New name',
      values: { token: '', server: 'https://new' },
    });

    expect(updated).toMatchObject({
      name: 'New name',
      values: { server: 'https://new' },
      secrets: ['token'],
    });
    expect(t.profiles.resolve('profile_1')).toEqual({
      token: 'old',
      server: 'https://new',
    });
    expect(t.stream).toEqual([{ type: 'profiles' }, { type: 'workflows' }]);
  });

  it('allows name change even if plugin is gone, but returns NOT_FOUND if value is changed', async () => {
    const repo = new FakePluginRepo([testPlugin()]);
    t = await createTestEngine({ plugins: repo });
    await t.engine.createProfile({ ...bot, values: { token: 'x' } });
    repo.replace([]);
    await t.engine.reloadPlugins();

    await expect(
      t.engine.updateProfile('profile_1', { name: 'Name only' }),
    ).resolves.toMatchObject({ name: 'Name only' });
    await expect(
      t.engine.updateProfile('profile_1', { values: { token: 'y' } }),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  it('returns INVALID if value does not match schema and does not update', async () => {
    t = await createTestEngine();
    await t.engine.createProfile({ ...bot, values: { token: 'x' } });
    await expect(
      t.engine.updateProfile('profile_1', { values: { server: 3 } }),
    ).rejects.toMatchObject({ code: 'INVALID' });
    expect(t.profiles.resolve('profile_1')).toEqual({ token: 'x' });
  });

  it('keeps alert on deletion and returns NOT_FOUND for missing plugin profile', async () => {
    t = await createTestEngine();
    await t.engine.createProfile({ ...bot, values: { token: 'x' } });
    t.stream.length = 0;

    await t.engine.deleteProfile('profile_1');

    expect(t.engine.listProfiles()).toEqual([]);
    expect(t.stream).toEqual([{ type: 'profiles' }, { type: 'workflows' }]);
    await expect(t.engine.deleteProfile('profile_1')).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });
    await expect(
      t.engine.updateProfile('profile_1', { name: 'x' }),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  it('validates workflow with updated plugin profile setting', async () => {
    t = await createTestEngine({
      validate: validateWorkflow,
      workflows: {
        w: workflow([
          pluginNode('s1', 'test/send', {
            profile: 'profile_1',
            inputs: { message: { value: 'Hello' } },
          }),
        ]),
      },
    });
    const codes = async () => {
      const { errors, warnings } = await t.engine.getWorkflow('w');
      return [...errors, ...warnings].map((issue) => issue.code);
    };
    expect(await codes()).toContain('profile-missing');

    await t.engine.createProfile({ ...bot, values: { token: 'x' } });

    expect(await codes()).not.toContain('profile-missing');
  });
});

describe('performs storage without secrets', () => {
  it('rejects if value contains secret field and does not include secret in error', async () => {
    t = await createTestEngine();
    const rejected = t.engine.createProfile({
      ...bot,
      values: { token: 'leaked-token', server: 'https://chat' },
      withoutSecrets: true,
    });
    await expect(rejected).rejects.toMatchObject({
      code: 'INVALID',
      issues: [
        {
          code: 'profile-secret-forbidden',
          message: expect.stringContaining('/token'),
          params: { path: ['token'] },
        },
      ],
    });
    const error = await rejected.catch((caught: unknown) => caught);
    expect(JSON.stringify(error)).not.toContain('leaked-token');
    expect(t.engine.listProfiles()).toEqual([]);
  });

  it('rejects if secret field is provided as empty string', async () => {
    t = await createTestEngine();
    await expect(
      t.engine.createProfile({
        ...bot,
        values: { token: '' },
        withoutSecrets: true,
      }),
    ).rejects.toMatchObject({ code: 'INVALID' });
  });

  it('validates other values when required secret is empty and saves', async () => {
    t = await createTestEngine();
    const created = await t.engine.createProfile({
      ...bot,
      values: { server: 'https://chat' },
      withoutSecrets: true,
    });
    expect(created).toMatchObject({
      values: { server: 'https://chat' },
      secrets: [],
    });
    await expect(
      t.engine.createProfile({
        ...bot,
        values: { server: 3 },
        withoutSecrets: true,
      }),
    ).rejects.toMatchObject({ code: 'INVALID' });
  });

  it('requires secret field if no display is present', async () => {
    t = await createTestEngine();
    await expect(
      t.engine.createProfile({ ...bot, values: { server: 'https://chat' } }),
    ).rejects.toMatchObject({ code: 'INVALID' });
  });

  it('preserves saved secret during update and rejects if secret field is passed', async () => {
    t = await createTestEngine();
    await t.engine.createProfile({ ...bot, values: { token: 'kept' } });

    const updated = await t.engine.updateProfile('profile_1', {
      values: { server: 'https://new' },
      withoutSecrets: true,
    });
    expect(updated).toMatchObject({
      values: { server: 'https://new' },
      secrets: ['token'],
    });
    expect(t.profiles.resolve('profile_1')).toEqual({
      token: 'kept',
      server: 'https://new',
    });
    await expect(
      t.engine.updateProfile('profile_1', {
        values: { token: 'new' },
        withoutSecrets: true,
      }),
    ).rejects.toMatchObject({ code: 'INVALID' });
    expect(t.profiles.resolve('profile_1')).toMatchObject({ token: 'kept' });
  });

  it('saves plugin profile without secret when updated without secret', async () => {
    t = await createTestEngine();
    await t.engine.createProfile({
      ...bot,
      values: {},
      withoutSecrets: true,
    });
    await expect(
      t.engine.updateProfile('profile_1', {
        name: 'New name',
        values: { server: 'https://x' },
        withoutSecrets: true,
      }),
    ).resolves.toMatchObject({ name: 'New name', secrets: [] });
  });

  it("returns a warning when no secret is provided in a node's plugin profile setting and removes it when a value is entered", async () => {
    t = await createTestEngine({
      validate: validateWorkflow,
      workflows: {
        w: workflow([
          pluginNode('s1', 'test/send', {
            profile: 'profile_1',
            inputs: { message: { value: 'Hello' } },
          }),
        ]),
      },
    });
    await t.engine.createProfile({
      ...bot,
      values: {},
      withoutSecrets: true,
    });
    const detail = await t.engine.getWorkflow('w');
    expect(detail.errors).toEqual([]);
    expect(detail.warnings).toContainEqual(
      expect.objectContaining({ code: 'PROFILE_SECRET_MISSING', node: 's1' }),
    );

    await t.engine.updateProfile('profile_1', { values: { token: 'x' } });

    const fixed = await t.engine.getWorkflow('w');
    expect(fixed.warnings.map((issue) => issue.code)).not.toContain(
      'PROFILE_SECRET_MISSING',
    );
  });
});

describe('keeps plugin profile settings saved in assistant conversation', () => {
  it('keeps record of the current conversation with a conversation ID when created or modified without a value', async () => {
    t = await createTestEngine();
    await t.engine.createChat({
      agent: 'claude',
      model: 'sonnet',
      text: 'Create a bot profile',
    });
    await t.engine.createProfile(
      { ...bot, values: { server: 'https://chat' }, withoutSecrets: true },
      { chat: 'chat_1' },
    );
    await t.engine.updateProfile(
      'profile_1',
      { name: 'New bot' },
      { chat: 'chat_1' },
    );
    await t.engine.idle();

    const saved = (await t.chatEvents('chat_1')).filter(
      (event) => event.kind === 'profile-saved',
    );
    expect(saved).toEqual([
      expect.objectContaining({
        kind: 'profile-saved',
        profile: 'profile_1',
        plugin: 'test',
        type: 'bot',
        name: 'Team bot',
        created: true,
      }),
      expect.objectContaining({ name: 'New bot', created: false }),
    ]);
    expect(JSON.stringify(saved)).not.toContain('https://chat');
  });

  it('keeps no record when conversation ID is missing or conversation does not exist', async () => {
    t = await createTestEngine();
    await expect(
      t.engine.createProfile(
        { ...bot, values: { token: 'x' } },
        { chat: 'chat_none' },
      ),
    ).resolves.toMatchObject({ id: 'profile_1' });
    await t.engine.idle();
    expect(t.stream.some((event) => event.type === 'chat-event')).toBe(false);
  });
});
