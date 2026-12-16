import type { PluginInfo } from '@yes-chef/core/api';
import { describe, expect, it } from 'vitest';
import { cliCommand, runSmoke, type SmokeDeps } from './smoke.js';

const URL = 'http://127.0.0.1:50123';

/** Response when a plugin bundled with a package is registered at `/api/plugins`. */
function builtin(id: string, ...names: string[]): PluginInfo {
  return {
    id,
    name: id,
    builtin: true,
    icon: true,
    profiles: [],
    sources: [],
    nodes: names.map((name) => ({
      use: id + '/' + name,
      name,
      title: name,
      icon: false,
    })),
  };
}
const chef = builtin('chef-core', 'notify', 'set-title', 'wait', 'write-file');
chef.sources = [
  { use: 'chef-core/files', name: 'files', title: 'Files', icon: false },
];

/** Responds only with `plugins` for `/api/plugins`, leaving everything else unchanged. */
function answeringPlugins(body: unknown, status = 200): Partial<SmokeDeps> {
  const base = fake();
  return {
    fetch: async (input) =>
      String(input) === `${URL}/api/plugins`
        ? Response.json(body, { status })
        : base.deps.fetch(input),
  };
}

interface Fake {
  deps: SmokeDeps;
  closed: () => number;
  cliCalls: string[];
}

function fake(overrides: Partial<SmokeDeps> = {}): Fake {
  let closed = 0;
  const cliCalls: string[] = [];
  const deps: SmokeDeps = {
    version: '1.2.3',
    start: async () => ({
      url: URL,
      close: async () => {
        closed += 1;
      },
    }),
    fetch: async (input) => {
      const url = String(input);
      if (url === `${URL}/api/health`) {
        return Response.json({ ok: true, name: 'yes-chef', version: '1.2.3' });
      }
      if (url === `${URL}/api/plugins`) {
        return Response.json([chef]);
      }
      if (url === `${URL}/`) {
        return new Response('<!doctype html><div id="root"></div>', {
          headers: { 'content-type': 'text/html; charset=utf-8' },
        });
      }
      return new Response('missing', { status: 404 });
    },
    runCli: async (apiUrl) => {
      cliCalls.push(apiUrl);
      return '[]\n';
    },
    ...overrides,
  };
  return { deps, closed: () => closed, cliCalls };
}

describe('runSmoke', () => {
  it('emits SMOKE OK and version if API, screen, base plugins, and CLI match', async () => {
    const { deps, closed, cliCalls } = fake();

    expect(await runSmoke(deps)).toEqual({ ok: true, line: 'SMOKE OK 1.2.3' });
    expect(cliCalls).toEqual([URL]);
    expect(closed()).toBe(1);
  });

  it('emits SMOKE FAIL with reason if workflow engine cannot start', async () => {
    const { deps } = fake({
      start: () => Promise.reject(new Error('port in use')),
    });

    expect(await runSmoke(deps)).toEqual({
      ok: false,
      line: 'SMOKE FAIL engine: port in use',
    });
  });

  it('returns error if health responds with a different version', async () => {
    const base = fake();
    const { deps, closed } = fake({
      fetch: async (input) =>
        String(input).endsWith('/api/health')
          ? Response.json({ ok: true, name: 'yes-chef', version: '9.9.9' })
          : base.deps.fetch(input),
    });

    const result = await runSmoke(deps);
    expect(result.ok).toBe(false);
    expect(result.line).toMatch(/^SMOKE FAIL health: /);
    expect(result.line).toContain('9.9.9');
    expect(closed()).toBe(1);
  });

  it('keeps error if screen file cannot be exported', async () => {
    const base = fake();
    const { deps } = fake({
      fetch: async (input) =>
        String(input) === `${URL}/`
          ? new Response('missing', { status: 404 })
          : base.deps.fetch(input),
    });

    expect((await runSmoke(deps)).line).toMatch(/^SMOKE FAIL view: /);
  });

  it('keeps error if core plugin not in list and closes workflow engine', async () => {
    const empty = fake(answeringPlugins([]));
    const others = fake(
      answeringPlugins([{ ...chef, id: 'other', builtin: false }]),
    );

    expect((await runSmoke(empty.deps)).line).toMatch(/^SMOKE FAIL plugins: /);
    expect((await runSmoke(others.deps)).line).toMatch(/^SMOKE FAIL plugins: /);
    expect(empty.closed()).toBe(1);
    expect(others.closed()).toBe(1);
  });

  it('keeps error if market plugin is embedded', async () => {
    const { deps } = fake(
      answeringPlugins([chef, builtin('telegram', 'send-message')]),
    );
    expect((await runSmoke(deps)).line).toContain(
      'unexpected builtin plugin telegram',
    );
  });

  it('returns error with reason if core plugin cannot be read', async () => {
    const { deps } = fake(
      answeringPlugins([
        { ...chef, error: 'File not found: index.js', nodes: [] },
      ]),
    );

    const { line } = await runSmoke(deps);
    expect(line).toMatch(/^SMOKE FAIL plugins: /);
    expect(line).toContain('File not found: index.js');
  });

  it.each([
    ['chef-core/notify', [builtin('chef-core', 'other')]],
    ['chef-core/set-title', [builtin('chef-core', 'notify')]],
    ['chef-core/wait', [builtin('chef-core', 'notify', 'set-title')]],
    [
      'chef-core/write-file',
      [builtin('chef-core', 'notify', 'set-title', 'wait')],
    ],
    ['chef-core/files', [{ ...chef, sources: [] }]],
  ] as const)('reports a missing built-in tool %s', async (name, body) => {
    const { deps, closed } = fake(answeringPlugins(body));
    const { line } = await runSmoke(deps);
    expect(line).toMatch(/^SMOKE FAIL plugins: /);
    expect(line).toContain(name);
    expect(closed()).toBe(1);
  });

  it('keeps error if plugin list not received or not an array', async () => {
    const failed = fake(answeringPlugins({ error: 'boom' }, 500));
    const notList = fake(answeringPlugins({ id: 'chef-core' }));

    expect((await runSmoke(failed.deps)).line).toMatch(/^SMOKE FAIL plugins: /);
    expect((await runSmoke(notList.deps)).line).toMatch(
      /^SMOKE FAIL plugins: /,
    );
  });

  it('keeps error if CLI does not output empty list and closes workflow engine', async () => {
    const printed = fake({ runCli: async () => 'Usage: yes-chef' });
    const thrown = fake({
      runCli: () => Promise.reject(new Error('exit code 2')),
    });

    expect((await runSmoke(printed.deps)).line).toBe(
      'SMOKE FAIL cli: printed "Usage: yes-chef"',
    );
    expect((await runSmoke(thrown.deps)).line).toBe(
      'SMOKE FAIL cli: exit code 2',
    );
    expect(printed.closed()).toBe(1);
    expect(thrown.closed()).toBe(1);
  });

  it('keeps reason in one line', async () => {
    const { deps } = fake({
      start: () => Promise.reject(new Error('first line\nsecond line')),
    });
    expect((await runSmoke(deps)).line).toBe(
      'SMOKE FAIL engine: first line second line',
    );
  });
});

describe('cliCommand', () => {
  it('runs yes-chef shell script directly on macOS and Linux', () => {
    expect(cliCommand('/tmp/home', 'darwin')).toEqual({
      file: '/tmp/home/bin/yes-chef',
      args: ['workflows'],
      shell: false,
    });
  });

  it('runs .cmd on Windows and wraps paths with spaces in quotes', () => {
    expect(cliCommand('C:\\Users\\Kim Lee\\.yes-chef', 'win32')).toEqual({
      file: '"C:\\Users\\Kim Lee\\.yes-chef\\bin\\yes-chef.cmd"',
      args: ['workflows'],
      shell: true,
    });
  });
});
