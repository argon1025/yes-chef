import { readFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import type { DoneRequest, JsonValue, ValidationResult } from '@yes-chef/core/api';
import { buildConfig } from './build-config.generated.js';
import { API_URL_ENV, CHAT_HEADER, CHAT_ID_ENV, RUN_ID_ENV } from './constants.js';

/** External dependencies that tests can replace. */
export interface Io {
  env: Record<string, string | undefined>;
  stdin: {
    isTTY: boolean;
    /** Read stdin to EOF. */
    read(): Promise<string>;
  };
  stdout(text: string): void;
  stderr(text: string): void;
  fetch: typeof fetch;
  /** Port in `{dataDir}/config.json`, or undefined if absent or invalid. */
  readConfigPort(): number | undefined;
}

const USAGE = `Usage: yes-chef <command> [options]

Commands:
  workflows                                    List workflows
  workflow <workflow id>                       Show a workflow definition
  workflow schema                              JSON Schema of a workflow definition
  workflow validate < workflow.json            Check a definition without saving;
                                               exits 1 if it has errors
  workflow save [<workflow id>] < workflow.json
                                               Save a definition: create it without an ID,
                                               replace that workflow with an ID
  plugins                                      Plugins with their nodes, data sources
                                               and plugin configuration profile types
  profiles                                     List plugin configuration profiles
                                               (secret field names only)
  profile save [<profile id>] < profile.json   Save a plugin configuration profile.
                                               Omit the ID to create one or supply it
                                               to update one. Secrets are not accepted.
  tasks [--workflow <id>] [--status <status>]  List tasks
  task [<task id>]                             Show a task (inside a node: its own task)
  task <task id> --events [--after <seq>] [--limit <n>]
                                               The task's conversation and progress log
  trigger <workflow id> [--input <text>]       Start a task; input is JSON or text,
                                               from --input or stdin
  done                                         Declare the node done; stdin is the result
                                               passed to the next node (inside a node only)
  ask                                          Declare the node is asking the user
                                               (inside a node only)

Options:
  -h, --help     Show this help
  --version      Show the version

Environment:
  ${API_URL_ENV}   API address (default: http://127.0.0.1:<port>, the port
                     from config.json or ${buildConfig.apiPort})
  ${RUN_ID_ENV}    Node run ID, set by the app inside a node
  ${CHAT_ID_ENV}   Assistant chat ID for the workflow assistant,
                     sent with every request as ${CHAT_HEADER}

Results are JSON on stdout; errors go to stderr.
Exit codes: 0 ok, 1 error, 2 app not running, 64 usage error.
`;
const string = { type: 'string' } as const;
const options = {
  help: { type: 'boolean', short: 'h' },
  version: { type: 'boolean' },
  workflow: string,
  status: string,
  input: string,
  events: { type: 'boolean' },
  after: string,
  limit: string,
} as const;
const parse = (args: string[]) => parseArgs({ args, options, allowPositionals: true });
type Values = ReturnType<typeof parse>['values'];
interface Request {
  path: string;
  method?: 'GET' | 'POST' | 'PUT';
  body?: unknown;
  validate?: boolean;
}
interface Args {
  io: Io;
  values: Values;
  args: string[];
  runId?: string;
}
interface Command {
  max?: number;
  flags?: readonly string[];
  request(input: Args): Request | number | Promise<Request | number>;
}

const segment = encodeURIComponent;
const pretty = (value: unknown) => `${JSON.stringify(value, null, 2)}\n`;
const message = (error: unknown) => (error instanceof Error ? error.message : String(error));
const stdin = (io: Io) => (io.stdin.isTTY ? '' : io.stdin.read());

function usage(io: Io, text: string) {
  io.stderr(`yes-chef: ${text}\n\n${USAGE}`);
  return 64;
}
function fail(io: Io, code: string, message: string) {
  io.stderr(pretty({ error: { code, message } }));
  return code === 'UNAVAILABLE' ? 2 : 1;
}

function list(path: string, ...flags: (keyof Values)[]): Command {
  return { flags, request: ({ values }) => ({ path: path + query(values, flags) }) };
}
function query(values: Values, keys: (keyof Values)[]) {
  const params = new URLSearchParams();
  for (const key of keys) {
    const value = values[key];
    if (typeof value === 'string') params.set(key, value);
  }
  return params.size ? `?${params}` : '';
}

function task({ io, values, args: [id], runId }: Args) {
  if (values.events) {
    if (id === undefined) return usage(io, 'task --events requires a task ID');
    return { path: `tasks/${segment(id)}/events${query(values, ['after', 'limit'])}` };
  }
  if (values.after !== undefined || values.limit !== undefined)
    return usage(io, '--after and --limit go with --events');
  if (id !== undefined) return { path: `tasks/${segment(id)}` };
  return runId ? { path: `runs/${segment(runId)}/task` } : usage(io, 'task requires a task ID outside a node');
}

function save(path: string, id: string | undefined, body: unknown): Request {
  return id === undefined ? { method: 'POST', path, body } : { method: 'PUT', path: `${path}/${segment(id)}`, body };
}

function editor(command: 'workflow' | 'profile'): Command {
  return {
    max: 2,
    async request({ io, args: [word, id] }) {
      if (command === 'workflow') {
        if (word === undefined) return usage(io, 'workflow requires a workflow ID or a subcommand');
        if (word !== 'save' && id !== undefined) return usage(io, `unexpected argument: ${id}`);
        if (word === 'schema') return { path: 'workflow-schema' };
        if (word !== 'save' && word !== 'validate') return { path: `workflows/${segment(word)}` };
      } else if (word !== 'save') {
        return usage(io, word === undefined ? 'profile requires a subcommand' : `unknown profile subcommand: ${word}`);
      }
      const text = await stdin(io);
      const what = command === 'profile' ? 'profile' : 'definition';
      if (!text.trim()) return usage(io, `${command} ${word} reads the ${what} as JSON from stdin`);
      let value: unknown;
      try {
        value = JSON.parse(text);
      } catch (error) {
        return fail(io, 'INVALID', `stdin is not JSON: ${message(error)}`);
      }
      if (command === 'profile') {
        if (!value || typeof value !== 'object' || Array.isArray(value))
          return fail(io, 'INVALID', 'the plugin configuration profile must be a JSON object');
        // Always set `withoutSecrets`, even if the input disables it. The engine then rejects secret values, which
        // keeps tokens out of the model and the conversation log.
        return save('profiles', id, { ...value, withoutSecrets: true });
      }
      const body = { definition: value };
      return word === 'validate'
        ? { method: 'POST', path: 'workflows/validate', body, validate: true }
        : save('workflows', id, body);
    },
  };
}

async function trigger({ io, args: [id], values }: Args): Promise<Request | number> {
  if (id === undefined) return usage(io, 'trigger requires a workflow ID');
  // Preserve an empty --input value. Strip only one trailing newline from piped input.
  const raw = values.input ?? (await stdin(io)).replace(/\r?\n$/, '');
  let input: JsonValue;
  try {
    input = JSON.parse(raw);
  } catch {
    input = values.input === undefined && !raw.trim() ? null : raw;
  }
  return { method: 'POST', path: `workflows/${segment(id)}/trigger`, body: { input } };
}

function declaration(command: 'ask' | 'done'): Command {
  return {
    async request({ io, runId }) {
      if (!runId) {
        io.stderr(`yes-chef ${command}: only works inside a node (${RUN_ID_ENV} is not set)\n`);
        return 1;
      }
      const body: DoneRequest | undefined = command === 'done' ? { result: await stdin(io) } : undefined;
      return { method: 'POST', path: `runs/${segment(runId)}/${command}`, body };
    },
  };
}

const commands: Record<string, Command> = {
  workflows: list('workflows'),
  workflow: editor('workflow'),
  plugins: list('plugins'),
  profiles: list('profiles'),
  profile: editor('profile'),
  tasks: list('tasks', 'workflow', 'status'),
  task: { max: 1, flags: ['events', 'after', 'limit'], request: task },
  trigger: { max: 1, flags: ['input'], request: trigger },
  ask: declaration('ask'),
  done: declaration('done'),
};

export async function run(argv: string[], io: Io): Promise<number> {
  let parsed;
  try {
    parsed = parse(argv);
  } catch (error) {
    return usage(io, message(error));
  }
  const {
    values,
    positionals: [command, ...args],
  } = parsed;
  if (values.help || values.version) {
    io.stdout(
      values.help
        ? USAGE
        : JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version + '\n',
    );
    return 0;
  }
  if (command === undefined) return usage(io, 'missing command');
  const spec = Object.hasOwn(commands, command) ? commands[command] : undefined;
  if (!spec) return usage(io, `unknown command: ${command}`);
  const flag = Object.keys(values).find((key) => !spec.flags?.includes(key));
  if (flag) return usage(io, `${command} does not take --${flag}`);
  const extra = args[spec.max ?? 0];
  if (extra !== undefined) return usage(io, `unexpected argument: ${extra}`);
  const request = await spec.request({ io, args, values, runId: io.env[RUN_ID_ENV] });
  return typeof request === 'number' ? request : call(io, request);
}

async function call(io: Io, { method = 'GET', path, body, validate }: Request) {
  const base = (io.env[API_URL_ENV] || `http://127.0.0.1:${io.readConfigPort() ?? buildConfig.apiPort}`).replace(
    /\/+$/,
    '',
  );
  const chat = io.env[CHAT_ID_ENV];
  const headers: Record<string, string> = chat ? { [CHAT_HEADER]: chat } : {};
  if (body !== undefined) headers['content-type'] = 'application/json';
  let response: Response;
  let text: string;
  try {
    response = await io.fetch(`${base}/api/${path}`, {
      method,
      headers,
      ...(body !== undefined && { body: JSON.stringify(body) }),
    });
    text = await response.text();
  } catch {
    return fail(io, 'UNAVAILABLE', `the yes-chef app is not running (no answer at ${base})`);
  }
  let result: unknown;
  try {
    result = JSON.parse(text);
  } catch {
    return fail(
      io,
      'BAD_RESPONSE',
      `unexpected answer from ${base} (HTTP ${response.status}); it may not be the yes-chef app`,
    );
  }
  const { ok, errors } = (result ?? {}) as { ok?: boolean; errors?: ValidationResult['errors'] | string[] };
  if (ok === false && Array.isArray(errors)) {
    for (const reason of errors) io.stderr(`${reason}\n`);
    return 1;
  }
  if (!response.ok) {
    io.stderr(pretty(result));
    return 1;
  }
  io.stdout(pretty(result));
  return validate && Array.isArray(errors) && errors.length ? 1 : 0;
}
