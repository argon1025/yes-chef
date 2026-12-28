import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  buildConfig,
  nodeCli,
  workflowExamples,
} from './build-config.generated.js';
import { run, type Io } from './run.js';

const api = `http://127.0.0.1:${buildConfig.apiPort}`;

interface Call {
  url: string;
  method: string;
  headers: Record<string, string>;
  body: unknown;
}

interface Setup {
  env?: Record<string, string>;
  /** Text from stdin. An absent value indicates an interactive terminal (TTY). */
  stdin?: string;
  port?: number;
  respond?: (call: Call) => Response;
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });

function setup({ env = {}, stdin, port, respond }: Setup = {}) {
  const calls: Call[] = [];
  const output = { stdout: '', stderr: '', stdinReads: 0 };
  const io: Io = {
    env,
    stdin: {
      isTTY: stdin === undefined,
      read: async () => {
        if (stdin === undefined) throw new Error('do not read from a terminal');
        output.stdinReads += 1;
        return stdin;
      },
    },
    stdout: (text) => {
      output.stdout += text;
    },
    stderr: (text) => {
      output.stderr += text;
    },
    fetch: async (input, init) => {
      const call: Call = {
        url: String(input),
        method: init?.method ?? 'GET',
        headers: Object.fromEntries(new Headers(init?.headers)),
        body:
          typeof init?.body === 'string' ? JSON.parse(init.body) : init?.body,
      };
      calls.push(call);
      return respond ? respond(call) : json({ ok: true });
    },
    readConfigPort: () => port,
  };
  return { io, calls, output };
}

describe('workflows', () => {
  it('inspects an original chat attachment by basename without reproducing the graph on stdin', async () => {
    const preview = {
      definition: { name: 'Sample' },
      plugins: [{ id: 'test', status: 'install' }],
    };
    const { io, calls, output } = setup({
      env: { YES_CHEF_CHAT_ID: 'chat_1' },
      respond: () => json(preview),
    });
    expect(await run(['workflow', 'inspect', 'My workflow.json'], io)).toBe(0);
    expect(output.stdinReads).toBe(0);
    expect(calls).toEqual([
      {
        method: 'POST',
        url: api + '/api/workflows/inspect-attachment',
        body: { filename: 'My workflow.json' },
        headers: {
          'content-type': 'application/json',
          'x-yes-chef-chat': 'chat_1',
        },
      },
    ]);
    expect(JSON.parse(output.stdout)).toEqual(preview);
  });

  it('does not inspect files outside a chat', async () => {
    const { io, calls } = setup();
    expect(await run(['workflow', 'inspect', 'local.json'], io)).toBe(64);
    expect(calls).toEqual([]);
  });
  it('retrieves workflow list and outputs as JSON', async () => {
    const workflows = [{ id: 'pr-review', name: 'PR review' }];
    const { io, calls, output } = setup({ respond: () => json(workflows) });

    expect(await run(['workflows'], io)).toBe(0);

    expect(calls).toEqual([
      {
        url: `${api}/api/workflows`,
        method: 'GET',
        headers: {},
        body: undefined,
      },
    ]);
    expect(output.stdout).toBe(`${JSON.stringify(workflows, null, 2)}\n`);
    expect(output.stderr).toBe('');
  });
});

describe('API address', () => {
  it('uses the port from config if port exists', async () => {
    const { io, calls } = setup({ port: 5000 });

    await run(['workflows'], io);

    expect(calls[0]?.url).toBe('http://127.0.0.1:5000/api/workflows');
  });

  it('takes address from environment variable before config', async () => {
    const { io, calls } = setup({
      env: { YES_CHEF_API_URL: 'http://127.0.0.1:6000' },
      port: 5000,
    });

    await run(['workflows'], io);

    expect(calls[0]?.url).toBe('http://127.0.0.1:6000/api/workflows');
  });

  it('keeps trailing slash from URL without duplication', async () => {
    const { io, calls } = setup({
      env: { YES_CHEF_API_URL: 'http://127.0.0.1:6000/' },
    });

    await run(['workflows'], io);

    expect(calls[0]?.url).toBe('http://127.0.0.1:6000/api/workflows');
  });
});

describe('tasks', () => {
  it('returns task list without filtering conditions', async () => {
    const { io, calls } = setup();

    expect(await run(['tasks'], io)).toBe(0);

    expect(calls[0]).toMatchObject({
      url: `${api}/api/tasks`,
      method: 'GET',
    });
  });

  it('filters tasks by workflow and status', async () => {
    const { io, calls } = setup();

    await run(['tasks', '--workflow', 'pr review', '--status', 'working'], io);

    expect(calls[0]?.url).toBe(
      `${api}/api/tasks?workflow=pr+review&status=working`,
    );
  });
});

describe('task', () => {
  it('returns task by ID', async () => {
    const detail = { task: { id: 't1' }, results: {}, runs: [] };
    const { io, calls, output } = setup({ respond: () => json(detail) });

    expect(await run(['task', 't1'], io)).toBe(0);

    expect(calls[0]).toMatchObject({
      url: `${api}/api/tasks/t1`,
      method: 'GET',
    });
    expect(output.stdout).toBe(`${JSON.stringify(detail, null, 2)}\n`);
  });

  it('returns own task when called without ID inside node', async () => {
    const { io, calls } = setup({ env: { YES_CHEF_RUN_ID: 'run-1' } });

    expect(await run(['task'], io)).toBe(0);

    expect(calls[0]?.url).toBe(`${api}/api/runs/run-1/task`);
  });

  it('returns task by ID when called with ID inside node', async () => {
    const { io, calls } = setup({ env: { YES_CHEF_RUN_ID: 'run-1' } });

    await run(['task', 't2'], io);

    expect(calls[0]?.url).toBe(`${api}/api/tasks/t2`);
  });

  it('URL encodes ID in path', async () => {
    const { io, calls } = setup({ env: { YES_CHEF_RUN_ID: 'r/1?' } });

    await run(['task', 'a/b c'], io);
    await run(['task'], io);

    expect(calls.map((call) => call.url)).toEqual([
      `${api}/api/tasks/a%2Fb%20c`,
      `${api}/api/runs/r%2F1%3F/task`,
    ]);
  });
});

describe('trigger', () => {
  const triggerUrl = `${api}/api/workflows/pr-review/trigger`;

  it('targets one CLI trigger and keeps the input unchanged', async () => {
    const { io, calls } = setup({ respond: () => json({ id: 't1' }) });
    expect(
      await run(
        ['trigger', 'pr-review', '--trigger', 'deploy', '--input', '{"pr":12}'],
        io,
      ),
    ).toBe(0);
    expect(calls[0]).toMatchObject({
      url: triggerUrl,
      body: { trigger: 'deploy', input: { pr: 12 } },
    });
  });

  it('sends input JSON and outputs created task', async () => {
    const task = { id: 't1', workflow: 'pr-review' };
    const { io, calls, output } = setup({ respond: () => json(task) });

    expect(
      await run(['trigger', 'pr-review', '--input', '{"pr":12}'], io),
    ).toBe(0);

    expect(calls).toEqual([
      {
        url: triggerUrl,
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: { input: { pr: 12 } },
      },
    ]);
    expect(output.stdout).toBe(`${JSON.stringify(task, null, 2)}\n`);
  });

  it('sends input as text if not readable as JSON', async () => {
    const { io, calls } = setup();

    await run(['trigger', 'pr-review', '--input', 'Fix the login bug'], io);

    expect(calls[0]?.body).toEqual({ input: 'Fix the login bug' });
  });

  it('sends standard input as input when --input is missing', async () => {
    const { io, calls } = setup({ stdin: '{ "pr": 12 }\n' });

    await run(['trigger', 'pr-review'], io);

    expect(calls[0]?.body).toEqual({ input: { pr: 12 } });
  });

  it('strips one trailing newline from input text', async () => {
    const { io, calls } = setup({ stdin: 'first line\nsecond line\n' });

    await run(['trigger', 'pr-review'], io);

    expect(calls[0]?.body).toEqual({ input: 'first line\nsecond line' });
  });

  it('skips reading standard input when --input is provided', async () => {
    const { io, calls, output } = setup({ stdin: '{"pr":99}' });

    await run(['trigger', 'pr-review', '--input', '{"pr":12}'], io);

    expect(calls[0]?.body).toEqual({ input: { pr: 12 } });
    expect(output.stdinReads).toBe(0);
  });

  it('keeps input as null when called without --input in terminal', async () => {
    const { io, calls } = setup();

    expect(await run(['trigger', 'pr-review'], io)).toBe(0);

    expect(calls[0]?.body).toEqual({ input: null });
  });

  it.each(['', '\n', '  \n'])(
    'keeps input as null when standard input is empty (%j)',
    async (stdin) => {
      const { io, calls } = setup({ stdin });

      await run(['trigger', 'pr-review'], io);

      expect(calls[0]?.body).toEqual({ input: null });
    },
  );

  it('returns an empty string when --input is an empty string', async () => {
    const { io, calls } = setup({ stdin: '{"pr":99}' });

    await run(['trigger', 'pr-review', '--input', ''], io);

    expect(calls[0]?.body).toEqual({ input: '' });
  });

  it('encodes the workflow ID', async () => {
    const { io, calls } = setup();

    await run(['trigger', 'a/b'], io);

    expect(calls[0]?.url).toBe(`${api}/api/workflows/a%2Fb/trigger`);
  });
});

describe('done', () => {
  const node = { YES_CHEF_RUN_ID: 'run-1' };

  it('returns input text unchanged', async () => {
    const { io, calls, output } = setup({
      env: node,
      stdin: '{ "summary": "done" }\n',
    });

    expect(await run(['done'], io)).toBe(0);

    expect(calls).toEqual([
      {
        url: `${api}/api/runs/run-1/done`,
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: { result: '{ "summary": "done" }\n' },
      },
    ]);
    expect(output.stdout).toBe('{\n  "ok": true\n}\n');
  });

  it('returns an empty string when called in terminal', async () => {
    const { io, calls } = setup({ env: node });

    expect(await run(['done'], io)).toBe(0);

    expect(calls[0]?.body).toEqual({ result: '' });
  });

  it('encodes the node execution ID', async () => {
    const { io, calls } = setup({ env: { YES_CHEF_RUN_ID: 'r/1' } });

    await run(['done'], io);

    expect(calls[0]?.url).toBe(`${api}/api/runs/r%2F1/done`);
  });

  it('rejects when called outside of node', async () => {
    const { io, calls, output } = setup({ stdin: '{}' });

    expect(await run(['done'], io)).toBe(1);

    expect(calls).toEqual([]);
    expect(output.stdout).toBe('');
    expect(JSON.parse(output.stderr)).toMatchObject({
      error: {
        code: 'INVALID',
        reason: 'NODE_REQUIRED',
        message: expect.stringContaining('YES_CHEF_RUN_ID'),
      },
    });
  });
});

describe('ask', () => {
  it('declares a question', async () => {
    const { io, calls, output } = setup({
      env: { YES_CHEF_RUN_ID: 'run-1' },
      stdin: 'unused input',
    });

    expect(await run(['ask'], io)).toBe(0);

    expect(calls).toEqual([
      {
        url: `${api}/api/runs/run-1/ask`,
        method: 'POST',
        headers: {},
        body: undefined,
      },
    ]);
    expect(output.stdout).toBe('{\n  "ok": true\n}\n');
    expect(output.stdinReads).toBe(0);
  });

  it('rejects when called outside a node', async () => {
    const { io, calls, output } = setup();

    expect(await run(['ask'], io)).toBe(1);

    expect(calls).toEqual([]);
    expect(output.stdout).toBe('');
    expect(JSON.parse(output.stderr)).toMatchObject({
      error: {
        code: 'INVALID',
        reason: 'NODE_REQUIRED',
        message: expect.stringContaining('YES_CHEF_RUN_ID'),
      },
    });
  });
});

describe('returns an error', () => {
  it('returns API error response as JSON to standard error and exits with 1', async () => {
    const error = {
      error: {
        code: 'NOT_FOUND',
        reason: 'TASK_NOT_FOUND',
        message: 'Task not found: t9',
        params: { task: 't9' },
      },
    };
    const { io, output } = setup({ respond: () => json(error, 404) });

    expect(await run(['task', 't9'], io)).toBe(1);

    expect(output.stdout).toBe('');
    expect(output.stderr).toBe(`${JSON.stringify(error, null, 2)}\n`);
  });

  it('writes the structured declaration error to stderr and exits with failure', async () => {
    const error = {
      error: {
        code: 'INVALID',
        reason: 'OUTPUT_SCHEMA',
        message: '/canShip must be boolean',
        params: {
          node: 'review',
          nodeName: 'Release check',
          detail: [
            {
              code: 'value-type',
              message: '/canShip must be boolean',
              params: { path: ['canShip'], types: ['boolean'] },
            },
          ],
        },
      },
    };
    const { io, output } = setup({
      env: { YES_CHEF_RUN_ID: 'run-1' },
      stdin: '{"canShip":"yes"}',
      respond: () => json(error, 422),
    });
    expect(await run(['done'], io)).toBe(1);
    expect(output.stdout).toBe('');
    expect(JSON.parse(output.stderr)).toEqual(error);
  });

  it('returns other error responses as JSON', async () => {
    const error = {
      error: {
        code: 'CONFLICT',
        reason: 'RUN_NOT_ACTIVE',
        message: 'Run has ended: run-1',
        params: { run: 'run-1' },
      },
    };
    const { io, output } = setup({
      env: { YES_CHEF_RUN_ID: 'run-1' },
      stdin: '{}',
      respond: () => json(error, 409),
    });

    expect(await run(['done'], io)).toBe(1);

    expect(output.stderr).toBe(`${JSON.stringify(error, null, 2)}\n`);
  });

  it('outputs UNAVAILABLE error when app is off and exits with 2', async () => {
    const { io, output } = setup({
      port: 5000,
      respond: () => {
        throw new TypeError('fetch failed');
      },
    });

    expect(await run(['workflows'], io)).toBe(2);

    expect(output.stdout).toBe('');
    expect(JSON.parse(output.stderr)).toEqual({
      error: {
        code: 'UNAVAILABLE',
        reason: 'ENGINE_OFFLINE',
        message: expect.stringMatching(
          /not running.*http:\/\/127\.0\.0\.1:5000/,
        ),
      },
    });
  });

  it('does not print non-JSON responses to standard output and exits with error', async () => {
    const { io, output } = setup({
      respond: () => new Response('<html>wrong server</html>'),
    });

    expect(await run(['workflows'], io)).toBe(1);

    expect(output.stdout).toBe('');
    expect(JSON.parse(output.stderr)).toEqual({
      error: {
        code: 'BAD_RESPONSE',
        reason: 'INVALID_RESPONSE',
        message: expect.stringContaining(`${api} (HTTP 200)`),
      },
    });
  });

  it('reports a malformed catalog without dumping plugin data or a stack trace', async () => {
    const { io, output } = setup({
      respond: () => json([{ name: 'private plugin' }]),
    });
    expect(await run(['plugins', '--summary'], io)).toBe(1);
    expect(output.stdout).toBe('');
    expect(JSON.parse(output.stderr)).toMatchObject({
      error: { code: 'BAD_RESPONSE', reason: 'INVALID_RESPONSE' },
    });
    expect(output.stderr).not.toContain('private plugin');
  });

  it.each([
    [['validate'], { errors: [] }],
    [['save'], { id: 7 }],
    [['summary', 'review'], { id: 'review' }],
  ] as const)(
    'rejects incomplete workflow responses for %j',
    async (args, data) => {
      const { io, output } = setup({ stdin: '{}', respond: () => json(data) });
      expect(await run(['workflow', ...args], io)).toBe(1);
      expect(output.stdout).toBe('');
      expect(JSON.parse(output.stderr).error.code).toBe('BAD_RESPONSE');
    },
  );

  it('does not forward an unrelated JSON error from a different server', async () => {
    const { io, output } = setup({
      respond: () => json({ error: 'Unexpected server response' }, 404),
    });
    expect(await run(['workflows'], io)).toBe(1);
    expect(JSON.parse(output.stderr)).toMatchObject({
      error: { code: 'BAD_RESPONSE', reason: 'INVALID_RESPONSE' },
    });
    expect(output.stderr).not.toContain('Unexpected server response');
  });

  it('converts non-JSON error responses to JSON error format', async () => {
    const { io, output } = setup({
      respond: () => new Response('Not Found', { status: 404 }),
    });

    expect(await run(['workflows'], io)).toBe(1);

    expect(JSON.parse(output.stderr)).toMatchObject({
      error: { code: 'BAD_RESPONSE', message: expect.stringContaining('404') },
    });
  });
});

describe('workflow', () => {
  const DEFINITION = { version: 1, name: 'Review', nodes: [] };

  it('reads the unparsed source without writing or consuming a definition', async () => {
    const raw = { id: 'broken', source: '{"version":\n' };
    const { io, calls, output } = setup({ respond: () => json(raw) });
    expect(await run(['workflow', 'broken', '--raw'], io)).toBe(0);
    expect(calls).toEqual([
      expect.objectContaining({
        url: `${api}/api/workflows/broken/source`,
        method: 'GET',
      }),
    ]);
    expect(JSON.parse(output.stdout)).toEqual(raw);
  });

  it('does not allow --raw on updates or other commands', async () => {
    const { io, calls } = setup();
    expect(await run(['workflow', 'save', 'w', '--raw'], io)).toBe(64);
    expect(await run(['profile', 'save', '--raw'], io)).toBe(64);
    expect(await run(['workflow', '--raw'], io)).toBe(64);
    expect(calls).toEqual([]);
  });

  it('returns workflow definition by workflow ID', async () => {
    const { io, calls } = setup();

    expect(await run(['workflow', 'pr review'], io)).toBe(0);

    expect(calls).toEqual([
      {
        url: `${api}/api/workflows/pr%20review`,
        method: 'GET',
        headers: {},
        body: undefined,
      },
    ]);
  });

  it("returns workflow definition's JSON Schema", async () => {
    const schema = { type: 'object' };
    const { io, calls, output } = setup({ respond: () => json(schema) });

    expect(await run(['workflow', 'schema'], io)).toBe(0);

    expect(calls[0]).toMatchObject({
      url: `${api}/api/workflow-schema`,
      method: 'GET',
    });
    expect(output.stdout).toBe(`${JSON.stringify(schema, null, 2)}\n`);
  });

  it('requests a workflow review with the assistant origin and no stdin', async () => {
    const { io, calls, output } = setup({ env: { YES_CHEF_CHAT_ID: 'c1' } });
    expect(await run(['workflow', 'demo', '--review'], io)).toBe(0);
    expect(calls).toMatchObject([
      {
        method: 'GET',
        url: api + '/api/workflows/demo/review',
        headers: { 'x-yes-chef-chat': 'c1' },
      },
    ]);
    expect(output.stdinReads).toBe(0);
    expect(await run(['workflow', 'demo', '--review', '--raw'], io)).not.toBe(
      0,
    );
    expect(calls).toHaveLength(1);
  });
  it('reads the saved graph without returning prompts, bindings or validation results', async () => {
    const definition = workflowExamples.review.definition;
    const detail = { id: 'review', definition, errors: [], warnings: [] };
    const { io, calls, output } = setup({ respond: () => json(detail) });
    expect(await run(['workflow', 'summary', 'review'], io)).toBe(0);
    expect(calls).toMatchObject([
      { method: 'GET', url: api + '/api/workflows/review' },
    ]);
    expect(output.stdinReads).toBe(0);
    expect(JSON.parse(output.stdout)).toEqual({
      id: detail.id,
      name: definition.name,
      triggers: [{ id: 'weekly', on: 'cron' }],
      start: 'draft',
      nodes: [
        { id: 'draft', name: 'Draft', type: 'agent' },
        { id: 'check', name: 'Review', type: 'review' },
        { id: 'finish', name: 'Accepted', type: 'end' },
      ],
      edges: definition.edges,
    });
  });

  it.each([0, 1])(
    'prints only errors and warnings when validation exits %i',
    async (status) => {
      const errors = status
        ? [{ code: 'no-start', message: 'Missing start node.' }]
        : [];
      const warnings = [{ code: 'no-trigger', message: 'Add a trigger.' }];
      const { io, calls, output } = setup({
        stdin: JSON.stringify(DEFINITION),
        respond: () =>
          json({ definition: status ? null : DEFINITION, errors, warnings }),
      });
      expect(await run(['workflow', 'validate'], io)).toBe(status);
      expect(calls).toMatchObject([
        {
          method: 'POST',
          url: api + '/api/workflows/validate',
          body: { definition: DEFINITION },
        },
      ]);
      expect(JSON.parse(output.stdout)).toEqual({ errors, warnings });
    },
  );

  it.each([
    ['POST', [], ''],
    ['PUT', ['pr-review'], '/pr-review'],
  ] as const)(
    'saves in one strict %s request and prints only the ID',
    async (method, args, suffix) => {
      const saved = {
        id: 'pr-review',
        definition: DEFINITION,
        errors: [],
        warnings: [],
      };
      const { io, calls, output } = setup({
        stdin: JSON.stringify(DEFINITION),
        respond: () => json(saved),
      });
      expect(await run(['workflow', 'save', ...args], io)).toBe(0);
      expect(calls).toEqual([
        {
          method,
          url: api + '/api/workflows' + suffix,
          headers: { 'content-type': 'application/json' },
          body: { definition: DEFINITION, strict: true },
        },
      ]);
      expect(JSON.parse(output.stdout)).toEqual({ id: saved.id });
    },
  );

  it.each(['WORKFLOW_INVALID', 'WORKFLOW_WARNINGS'])(
    'reports %s on stderr without a save receipt',
    async (reason) => {
      const error = {
        error: {
          code: 'INVALID',
          reason,
          message: 'Workflow not saved.',
          issues: [{ code: 'no-start', message: 'Missing start node.' }],
        },
      };
      const { io, output } = setup({
        stdin: '{"canShip":"yes"}',
        respond: () => json(error, 422),
      });

      expect(await run(['workflow', 'save'], io)).toBe(1);

      expect(output.stderr).toBe(`${JSON.stringify(error, null, 2)}\n`);
      expect(output.stdout).toBe('');
    },
  );

  it('exits with 1 if standard input is not JSON', async () => {
    const { io, calls, output } = setup({ stdin: '{ name: Review' });

    expect(await run(['workflow', 'save'], io)).toBe(1);

    expect(calls).toEqual([]);
    expect(JSON.parse(output.stderr)).toMatchObject({
      error: { code: 'INVALID' },
    });
  });
});

describe('loads plugins and profiles', () => {
  it.each([
    ['plugins', '/api/plugins'],
    ['profiles', '/api/profiles'],
  ])('%s retrieves %s', async (command, path) => {
    const { io, calls } = setup();

    expect(await run([command], io)).toBe(0);

    expect(calls).toEqual([
      {
        url: `${api}${path}`,
        method: 'GET',
        headers: {},
        body: undefined,
      },
    ]);
  });
});

describe('profile save', () => {
  const PROFILE = {
    plugin: 'telegram',
    type: 'bot',
    name: 'Team bot',
    values: { chat: '42' },
  };

  it('returns a secret when no id is provided', async () => {
    const { io, calls } = setup({ stdin: JSON.stringify(PROFILE) });

    expect(await run(['profile', 'save'], io)).toBe(0);

    expect(calls).toEqual([
      {
        url: `${api}/api/profiles`,
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: { ...PROFILE, withoutSecrets: true },
      },
    ]);
  });

  it('forces withoutSecrets on profile updates even if the input sets it to false', async () => {
    const { io, calls } = setup({
      stdin: JSON.stringify({ name: 'New bot', withoutSecrets: false }),
    });

    expect(await run(['profile', 'save', 'profile_1'], io)).toBe(0);

    expect(calls[0]).toMatchObject({
      url: `${api}/api/profiles/profile_1`,
      method: 'PUT',
      body: { name: 'New bot', withoutSecrets: true },
    });
  });

  it.each(['[]', '"Bot"', 'null'])(
    'returns 1 when input is not an object like %s',
    async (stdin) => {
      const { io, calls } = setup({ stdin });

      expect(await run(['profile', 'save'], io)).toBe(1);

      expect(calls).toEqual([]);
    },
  );

  it('outputs error and returns 1 when secret is present and rejected', async () => {
    const { io, output } = setup({
      stdin: JSON.stringify({ ...PROFILE, values: { token: 'x' } }),
      respond: () =>
        json(
          {
            error: {
              code: 'INVALID',
              reason: 'SECRET_NOT_ALLOWED',
              message: 'Cannot supply secrets',
              issues: [
                {
                  code: 'profile-secret-forbidden',
                  message: '/token',
                  params: { field: '/token' },
                },
              ],
            },
          },
          422,
        ),
    });

    expect(await run(['profile', 'save'], io)).toBe(1);

    expect(JSON.parse(output.stderr).error.issues).toMatchObject([
      { code: 'profile-secret-forbidden', params: { field: '/token' } },
    ]);
  });
});

describe('task --events', () => {
  it('retrieves task history', async () => {
    const { io, calls } = setup();

    expect(await run(['task', 't1', '--events'], io)).toBe(0);

    expect(calls[0]).toMatchObject({
      url: `${api}/api/tasks/t1/events`,
      method: 'GET',
    });
  });

  it('reads with --after and --limit', async () => {
    const { io, calls } = setup();

    await run(['task', 't1', '--events', '--after', '20', '--limit', '50'], io);

    expect(calls[0]?.url).toBe(`${api}/api/tasks/t1/events?after=20&limit=50`);
  });
});

describe('assistant conversation CLI', () => {
  it('sends header to all requests when assistant conversation id is present', async () => {
    const { io, calls } = setup({
      env: { YES_CHEF_CHAT_ID: 'chat_1' },
      stdin: '{}',
    });

    await run(['workflows'], io);
    await run(['workflow', 'save'], io);

    expect(calls.map((call) => call.headers)).toEqual([
      { 'x-yes-chef-chat': 'chat_1' },
      { 'content-type': 'application/json', 'x-yes-chef-chat': 'chat_1' },
    ]);
  });

  it('rejects done and ask when node execution id is missing in assistant conversation', async () => {
    const { io, calls } = setup({ env: { YES_CHEF_CHAT_ID: 'chat_1' } });

    expect(await run(['done'], io)).toBe(1);
    expect(await run(['ask'], io)).toBe(1);

    expect(calls).toEqual([]);
  });
});

describe('workflow assistant discovery', () => {
  const env = { YES_CHEF_CHAT_ID: 'chat_1' };

  it('lists design choices and loads one example at a time without reading a workflow', async () => {
    const { io, output, calls } = setup({ env });
    expect(await run(['help', 'workflow'], io)).toBe(0);
    expect(output.stdout).not.toMatch(/^\{/m);
    expect(output.stdout).toContain('explicit end');
    for (const [name, { guide, definition }] of Object.entries(
      workflowExamples,
    )) {
      expect(output.stdout).toContain(
        `yes-chef help workflow ${name}  ${guide}`,
      );
      const detail = setup({ env });
      expect(await run(['help', 'workflow', name], detail.io)).toBe(0);
      expect(
        detail.output.stdout.split('\n').filter((line) => line.startsWith('{')),
      ).toEqual([JSON.stringify(definition)]);
      expect(detail.calls).toEqual([]);
    }
    expect(await run(['help', 'workflow', 'unknown'], io)).toBe(64);
    expect(calls).toEqual([]);
  });

  it('keeps the full workflow examples available together in standalone help', async () => {
    const { io, output, calls } = setup();
    expect(await run(['help', 'workflow'], io)).toBe(0);
    const examples = output.stdout
      .split('\n')
      .filter((line) => line.startsWith('{'))
      .map((line) => JSON.parse(line));
    expect(examples).toHaveLength(4);
    const [definition, delivery, routing, batch] = examples;
    expect(definition.triggers).toEqual([
      { id: 'weekly', on: 'cron', cron: '0 13 * * 5' },
    ]);
    expect(definition.edges).toContainEqual({
      from: 'check',
      to: 'draft',
      repeat: { session: 'continue' },
    });
    expect(definition.nodes.at(-1)).toMatchObject({
      type: 'end',
      outcome: 'done',
      result: 'draft',
    });
    expect(delivery.input.properties.audience).toMatchObject({
      enum: ['team', 'customers'],
      default: 'customers',
    });
    expect(delivery.edges).toEqual([
      { from: 'collect', to: 'draft' },
      { from: 'draft', to: 'check' },
      { from: 'check', to: 'draft', repeat: { session: 'continue' } },
      { from: 'check', to: 'send' },
      { from: 'send', to: 'finish' },
    ]);
    expect(
      delivery.nodes.find((node: { id: string }) => node.id === 'send').inputs
        .body,
    ).toBe('draft');
    expect(routing.taskMode).toBe('each');
    expect(routing.edges).toContainEqual({
      from: 'route',
      when: 'default',
      to: 'incomplete',
    });
    expect(routing.nodes.at(-1).outcome).toBe('failed');
    expect(batch.taskMode).toBe('batch');
    expect(batch.triggers).toEqual(routing.triggers);
    expect(calls).toEqual([]);
  });

  it('lists concise capabilities and selects one schema with only its required profile', async () => {
    const send = {
      use: 'mail/send',
      title: 'Send',
      profile: 'sender',
      input: { type: 'object' },
    };
    const sender = { name: 'sender', schema: { type: 'object' } };
    const mail = {
      id: 'mail',
      name: 'Mail',
      nodes: [send],
      profiles: [sender, { name: 'reader' }],
      sources: [{ use: 'mail/inbox', title: 'Inbox' }],
    };
    const other = {
      id: 'chat',
      name: 'Chat',
      nodes: [],
      sources: [],
      profiles: [],
    };
    async function plugins(...args: string[]) {
      const { io, output } = setup({ env, respond: () => json([mail, other]) });
      expect(await run(['plugins', ...args], io)).toBe(0);
      return JSON.parse(output.stdout);
    }
    expect(await plugins()).toEqual([mail, other]);
    expect(await plugins('--summary')).toMatchObject([
      { nodes: [{ use: 'mail/send' }], profiles: ['sender', 'reader'] },
      { id: 'chat' },
    ]);
    expect(JSON.stringify(await plugins('--summary'))).not.toMatch(
      /schema|input/,
    );
    expect(await plugins('mail')).toEqual([mail]);
    expect(await plugins('mail/send')).toEqual([
      { ...mail, profiles: [sender], sources: [] },
    ]);
    expect(await plugins('missing')).toEqual([]);
  });

  it('shows authoring commands without node instructions or environment details', async () => {
    const { io, calls, output } = setup({ env });
    expect(await run(['help'], io)).toBe(0);
    expect(output.stdout).toContain('agents');
    expect(output.stdout).toContain('workflow validate');
    expect(output.stdout).not.toMatch(
      /\b(done|ask|context)\b|--result|YES_CHEF_/,
    );
    expect(await run(['help', 'context'], io)).toBe(64);
    expect(output.stderr).not.toContain('context --map');
    expect(calls).toEqual([]);
  });

  it.each(['ask', 'done'])(
    'explains %s when designing a workflow without granting node commands',
    async (command) => {
      const { io, output, calls } = setup({ env });
      expect(await run(['help', command], io)).toBe(0);
      expect(output.stdout).toContain('a single agent node');
      expect(output.stdout).toContain('only work inside a running node');
      expect(await run([command], io)).toBe(1);
      expect(calls).toEqual([]);
    },
  );

  it.each([
    ['workflow summary', 'triggers', 'connections'],
    ['workflow validate', 'without saving', 'permissions'],
    ['workflow save', 'replaces', 'Resuming'],
    ['workflow save', 'input.properties.<field>.default', 'ui.manualText'],
    ['workflow schema', '"default":5', 'manual form only'],
    ['profile save', 'values', 'secrets'],
    ['agents', 'models[].id', 'permissionModes[].id'],
    ['agents', 'models[].efforts', 'CLI default'],
    ['trigger', 'real task', 'validate'],
  ])(
    'supports both help forms for %s without executing anything',
    async (topic, first, second) => {
      const args = topic.split(' ');
      const a = setup({ env, stdin: '{}' });
      const b = setup({ env, stdin: '{}' });
      expect(await run(['help', ...args], a.io)).toBe(0);
      expect(await run([...args, '--help'], b.io)).toBe(0);
      expect(b.output).toEqual(a.output);
      expect(a.output.stdout).toContain(first);
      expect(a.output.stdout).toContain(second);
      expect(a.output.stdinReads).toBe(0);
      expect([...a.calls, ...b.calls]).toEqual([]);
    },
  );

  it('retrieves the current models, effort levels and permission IDs from the same API as the app', async () => {
    const agents = [
      {
        id: 'test',
        status: 'available',
        models: [{ id: 'test-only', efforts: ['low', 'high'] }],
        permissionModes: [{ id: 'read-only' }],
      },
    ];
    const { io, calls, output } = setup({ env, respond: () => json(agents) });
    expect(await run(['agents'], io)).toBe(0);
    expect(calls).toEqual([
      {
        url: `${api}/api/agents`,
        method: 'GET',
        headers: { 'x-yes-chef-chat': 'chat_1' },
        body: undefined,
      },
    ]);
    expect(JSON.parse(output.stdout)).toEqual(agents);
  });
});

describe('workflow node commands', () => {
  const env = { YES_CHEF_RUN_ID: 'run/1' };
  for (const role of ['task', 'list'] as const) {
    it.each([...nodeCli[role]])(
      `${role} can use the advertised $args syntax`,
      async ({ args }) => {
        const scope = { ...env, YES_CHEF_RUN_KIND: role };
        const help = setup({ env: scope });
        expect(await run(['help'], help.io)).toBe(0);
        expect(help.output.stdout).toContain(args.join(' '));
        const examples: Record<string, string> = {
          '<command>': 'done',
          '<node>': 'plan',
          '<n>': '1',
        };
        const example = args.map((value) => examples[value] ?? value);
        const { io, calls } = setup({ env: scope, stdin: '[]' });
        expect(await run(example, io)).toBe(0);
        expect(calls).toHaveLength(args[0] === 'help' ? 0 : 1);
      },
    );
  }

  it('shows only list submission help when a trigger collects its items', async () => {
    const { io, output, calls } = setup({
      env: { ...env, YES_CHEF_RUN_KIND: 'list' },
    });
    expect(await run(['help'], io)).toBe(0);
    expect(output.stdout).toContain('JSON array');
    expect(output.stdout).not.toMatch(/context|ask|task|workflow save/);
    expect(await run(['help', 'context'], io)).toBe(64);
    expect(calls).toEqual([]);
  });
  it.each(['help', '-h', '--help'])(
    'shows node commands offline with %s',
    async (command) => {
      const { io, calls, output } = setup({ env });
      expect(await run([command], io)).toBe(0);
      for (const text of [
        'help <command>',
        'context --map',
        'context --output',
        'task --result <node>',
        'task --round <n>',
        'task --history',
        'done',
        'stdin',
        'ask',
        'approval',
      ]) {
        expect(output.stdout).toContain(text);
      }
      expect(output.stdout).not.toMatch(
        /workflow save|profile save|--events|YES_CHEF_CHAT_ID/,
      );
      expect(output.stderr).toBe('');
      expect(calls).toEqual([]);
    },
  );

  it.each([
    ['context', 'workspace', 'done'],
    ['done', "yes-chef done <<'EOF'", '--map'],
    ['task', 'task --result <node>', '--events'],
    [
      'ask',
      'without arguments or stdin. Ask the question in your final reply.',
      'yes-chef done',
    ],
  ])(
    'shows focused usage for %s without contacting the host',
    async (topic, expected, absent) => {
      const { io, calls, output } = setup({ env });
      expect(await run(['help', topic], io)).toBe(0);
      expect(output.stdout).toContain(expected);
      expect(output.stdout).not.toContain(absent);
      expect(calls).toEqual([]);
    },
  );

  it('keeps administrative help available outside a node', async () => {
    const { io, output } = setup();
    expect(await run(['help', 'workflow'], io)).toBe(0);
    expect(output.stdout).toContain('workflow save');
    expect(output.stdout).not.toContain('profile save');
  });

  it.each([
    { argv: ['context'], path: 'context' },
    { argv: ['context', '--map'], path: 'context?view=map' },
    { argv: ['context', '--output'], path: 'context?view=output' },
    { argv: ['task', '--round', '2'], path: 'rounds/2' },
    { argv: ['task', '--history'], path: 'history' },
    { argv: ['task', '--result', 'plan_1-a'], path: 'results/plan_1-a' },
    { argv: ['task', '--result', '-plan'], path: 'results/-plan' },
    { argv: ['task', '--result', '--plan'], path: 'results/--plan' },
    { argv: ['task', '--result', '--help'], path: 'results/--help' },
  ])('looks up $argv for the current run only', async ({ argv, path }) => {
    const { io, calls, output } = setup({
      env,
      stdin: 'ignore',
      respond: () => json({ node: 'current' }),
    });
    expect(await run(argv, io)).toBe(0);
    expect(calls).toEqual([
      {
        url: `${api}/api/runs/run%2F1/${path}`,
        method: 'GET',
        headers: {},
        body: undefined,
      },
    ]);
    expect(JSON.parse(output.stdout)).toEqual({ node: 'current' });
    expect(output.stdinReads).toBe(0);
  });

  it.each([
    'help workflow',
    'help workflow review',
    'help context more',
    'help unknown',
    'context --map --output',
    'context extra',
    'context --events',
    'task t1 --result n1',
    'task --result n1 --events',
    'task --result n1 --after 1',
    'task --result ..',
    'task --result a/b',
    'task --result',
    'task --round',
    'task --round 0',
    'task --round -1',
    'task --round 1.5',
    'task --round 02',
    'task --round a/b',
    'task --round 9007199254740992',
    'task --round 1 --result n1',
    'task --round 1 --events',
    'task t1 --round 1',
    'task t1 --history',
    'task --history --round 1',
    'task --result n1 --history',
    'task --history --events',
  ])('rejects %s without exposing administrative usage', async (command) => {
    const { io, calls, output } = setup({ env });
    expect(await run(command.split(' '), io)).toBe(64);
    expect(calls).toEqual([]);
    expect(output.stderr).toContain('Usage: yes-chef');
    expect(output.stderr).not.toContain('workflow save');
  });

  it.each(['context', 'task --result n1', 'task --round 1', 'task --history'])(
    'requires a run for %s',
    async (command) => {
      const { io, calls } = setup();
      expect(await run(command.split(' '), io)).toBe(64);
      expect(calls).toEqual([]);
    },
  );
});

describe('shows help and version', () => {
  it('distinguishes the review and compose contracts in workflow schema help', async () => {
    const { io, output, calls } = setup();
    expect(await run(['help', 'workflow', 'schema'], io)).toBe(0);
    expect(output.stdout).toContain(
      'review node needs one normal exit and one repeat edge',
    );
    expect(output.stdout).toContain('Use compose to build a new value');
    expect(output.stdout).toContain('{{$workflow.shared}}');
    expect(output.stdout).toContain('{{$task.workspace}}');
    expect(calls).toEqual([]);
  });

  it.each(['help', '--help', '-h'])(
    '%s writes usage to stdout',
    async (flag) => {
      const { io, calls, output } = setup();

      expect(await run([flag], io)).toBe(0);

      for (const word of [
        'workflows',
        'tasks',
        'task',
        'trigger',
        'done',
        'ask',
        'YES_CHEF_API_URL',
        'YES_CHEF_RUN_ID',
        'YES_CHEF_CHAT_ID',
        'workflow schema',
        'workflow validate',
        'workflow save',
        'plugins',
        'profiles',
        'profile save',
        '--events',
      ]) {
        expect(output.stdout).toContain(word);
      }
      expect(output.stderr).toBe('');
      expect(calls).toEqual([]);
    },
  );

  it('--version outputs the version from package.json', async () => {
    const { version } = JSON.parse(
      readFileSync(new URL('../package.json', import.meta.url), 'utf8'),
    ) as { version: string };
    const { io, calls, output } = setup();

    expect(await run(['--version'], io)).toBe(0);

    expect(output.stdout).toBe(`${version}\n`);
    expect(calls).toEqual([]);
  });
});

describe('returns usage error', () => {
  it.each([
    { name: 'missing command', argv: [] },
    { name: 'unknown command', argv: ['deploy'] },
    { name: 'an inherited object property as a command', argv: ['toString'] },
    { name: 'unknown flag', argv: ['workflows', '--all'] },
    { name: 'missing flag value', argv: ['tasks', '--workflow'] },
    {
      name: 'flag for a different command',
      argv: ['workflows', '--input', '{}'],
    },
    { name: 'extra argument', argv: ['task', 't1', 't2'] },
    {
      name: 'unexpected argument to a command that takes none',
      argv: ['workflows', 'x'],
    },
    { name: 'missing workflow ID for trigger', argv: ['trigger'] },
    { name: 'missing task ID outside a node', argv: ['task'] },
    { name: 'missing workflow subcommand', argv: ['workflow'] },
    { name: 'missing workflow summary ID', argv: ['workflow', 'summary'] },
    {
      name: 'workflow summary flag',
      argv: ['workflow', 'validate', '--summary'],
    },
    { name: 'workflow strict flag', argv: ['workflow', 'save', '--strict'] },
    { name: 'extra argument after workflow ID', argv: ['workflow', 'w', 'x'] },
    {
      name: 'extra argument to workflow schema',
      argv: ['workflow', 'schema', 'x'],
    },
    {
      name: 'extra argument to workflow save',
      argv: ['workflow', 'save', 'w', 'x'],
    },
    { name: 'missing profile subcommand', argv: ['profile'] },
    {
      name: 'unknown profile subcommand',
      argv: ['profile', 'delete', 'p1'],
    },
    { name: 'missing task ID for task --events', argv: ['task', '--events'] },
    {
      name: '--after without --events',
      argv: ['task', 't1', '--after', '3'],
    },
    {
      name: '--limit without --events',
      argv: ['task', 't1', '--limit', '3'],
    },
    { name: '--events with another command', argv: ['tasks', '--events'] },
  ])(
    '$name outputs usage to standard error and exits with code 64',
    async ({ argv }) => {
      const { io, calls, output } = setup({ stdin: '{}' });

      expect(await run(argv, io)).toBe(64);

      expect(output.stderr).toContain('Usage: yes-chef');
      expect(output.stdout).toBe('');
      expect(calls).toEqual([]);
      expect(output.stdinReads).toBe(0);
    },
  );

  it.each([
    ['workflow', 'validate'],
    ['workflow', 'save'],
    ['profile', 'save'],
  ])(
    '%s %s called in terminal exits with code 64 without waiting for standard input',
    async (...argv) => {
      const { io, calls, output } = setup();

      expect(await run(argv, io)).toBe(64);

      expect(output.stderr).toContain('from stdin');
      expect(calls).toEqual([]);
    },
  );

  it('exits with code 64 if standard input is empty', async () => {
    const { io, calls } = setup({ stdin: ' \n' });

    expect(await run(['workflow', 'save'], io)).toBe(64);

    expect(calls).toEqual([]);
  });

  it('returns usage errors with the same fields as server failures', async () => {
    const { io, output } = setup();

    await run(['deploy'], io);

    expect(JSON.parse(output.stderr)).toEqual({
      error: {
        code: 'USAGE',
        reason: 'INVALID_ARGUMENTS',
        message: 'unknown command: deploy',
        params: { help: expect.stringContaining('Usage: yes-chef') },
      },
    });
  });
});
