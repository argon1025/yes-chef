import { readFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import type {
  ApiErrorCode,
  Failure,
  DoneRequest,
  JsonValue,
  PluginInfo,
  WorkflowDetail,
  WorkflowIssues,
} from '@yes-chef/core/api';
import { buildConfig, nodeCli } from './build-config.generated.js';
import { helpText } from './help.js';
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

const nodeId = new RegExp(nodeCli.idPattern);
const contextFlags = nodeCli.task.flatMap(({ args }) =>
  args[0] === 'context' ? args.slice(1).map((flag) => flag.slice(2)) : [],
);
const idFlags = new Set<string>([
  '--trigger',
  ...nodeCli.task.flatMap(({ args: [, flag, parameter] }) => (flag && parameter === '<node>' ? [flag] : [])),
]);
const string = { type: 'string' } as const;
const options = {
  ...Object.fromEntries(contextFlags.map((flag) => [flag, { type: 'boolean' }])),
  help: { type: 'boolean', short: 'h' },
  version: { type: 'boolean' },
  workflow: string,
  trigger: string,
  status: string,
  input: string,
  events: { type: 'boolean' },
  after: string,
  limit: string,
  result: string,
  round: string,
  history: { type: 'boolean' },
  summary: { type: 'boolean' },
  raw: { type: 'boolean' },
  review: { type: 'boolean' },
} as const;
function parse(argv: string[]) {
  // Bind literal IDs to their options before parseArgs interprets a leading dash as another flag.
  const args = [...argv];
  for (const [index, flag] of args.entries()) {
    if (flag === '--') break;
    const value = args[index + 1];
    if (idFlags.has(flag) && value?.startsWith('-')) args.splice(index, 2, flag + '=' + value);
  }
  return parseArgs({ args, options, allowPositionals: true });
}
type Values = ReturnType<typeof parse>['values'];
interface PluginQuery {
  selector?: string;
  summary?: boolean;
}
interface Request {
  path: string;
  method?: 'GET' | 'POST' | 'PUT';
  body?: unknown;
  workflow?: 'validate' | 'save' | 'summary';
  plugins?: PluginQuery;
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

type CliErrorCode = ApiErrorCode | 'USAGE' | 'UNAVAILABLE' | 'BAD_RESPONSE';

function fail(io: Io, error: Failure<CliErrorCode>, exit = 1) {
  io.stderr(pretty({ error }));
  return exit;
}

function usage(io: Io, message: string) {
  return fail(io, { code: 'USAGE', reason: 'INVALID_ARGUMENTS', message, params: { help: helpText(io.env)! } }, 64);
}

function help({ io, args }: Args) {
  const topic = args.join(' ');
  const text = helpText(io.env, topic);
  if (!text) return usage(io, `unknown help topic: ${topic}`);
  io.stdout(text);
  return 0;
}

function context({ io, values, runId }: Args) {
  if (!runId) return usage(io, `context only works inside a node (${RUN_ID_ENV} is not set)`);
  const [view, extra] = Object.keys(values);
  if (extra) return usage(io, 'choose one context view');
  return { path: `runs/${segment(runId)}/context${view ? `?view=${view}` : ''}` };
}

function list(path: string, ...flags: (keyof Values)[]): Command {
  return { flags, request: ({ values }) => ({ path: path + query(values, flags) }) };
}

function selectPlugins(items: PluginInfo[], { selector, summary }: PluginQuery) {
  const parts = (list: { use: string; title: string; profile?: string }[]) =>
    summary ? list.map(({ use, title, profile }) => ({ use, title, profile })) : list;
  return items.flatMap((item) => {
    const all = selector === undefined || item.id === selector;
    const nodes = item.nodes.filter(({ use }) => all || use === selector);
    const sources = item.sources.filter(({ use }) => all || use === selector);
    if (!all && !nodes.length && !sources.length) return [];
    const profiles = all
      ? item.profiles
      : item.profiles.filter(
          ({ name }) => nodes.some((n) => n.profile === name) || sources.some((s) => s.profile === name),
        );
    const { id, name, error } = item;
    return [
      {
        ...(summary ? { id, name, error } : item),
        nodes: parts(nodes),
        sources: parts(sources),
        profiles: summary ? profiles.map((profile) => profile.name) : profiles,
      },
    ];
  });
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
  if (values.history) {
    if (!runId || id !== undefined || Object.keys(values).length > 1)
      return usage(io, 'task --history is only available to the current node without other arguments');
    return { path: `runs/${segment(runId)}/history` };
  }
  if (values.round !== undefined) {
    if (!runId || id !== undefined || Object.keys(values).length > 1)
      return usage(io, 'task --round <n> only accepts a round number for the current node');
    if (!/^[1-9]\d*$/.test(values.round) || !Number.isSafeInteger(Number(values.round)))
      return usage(io, 'round must be a positive integer');
    return { path: `runs/${segment(runId)}/rounds/${values.round}` };
  }
  if (values.result !== undefined) {
    if (!runId || id !== undefined || Object.keys(values).length > 1)
      return usage(io, 'task --result <node> only accepts a node ID in the current task');
    if (!nodeId.test(values.result)) return usage(io, 'invalid node ID');
    return { path: `runs/${segment(runId)}/results/${segment(values.result)}` };
  }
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

function workflowSummary({ id, definition }: WorkflowDetail) {
  const { name, taskMode, triggers, start, nodes, edges } = definition;
  return {
    id,
    name,
    taskMode,
    triggers: triggers.map(({ id, on }) => ({ id, on })),
    start,
    nodes: nodes.map(({ id, name, type }) => ({ id, name, type })),
    edges,
  };
}

function editor(command: 'workflow' | 'profile'): Command {
  return {
    max: 2,
    flags: command === 'workflow' ? ['raw', 'review'] : [],
    async request({ io, args: [word, id], values }) {
      if (command === 'workflow') {
        if (word === undefined) return usage(io, 'workflow requires a workflow ID or a subcommand');
        if (values.review) {
          if (values.raw || id !== undefined)
            return usage(io, 'workflow --review takes one workflow ID and no other options');
          return { path: `workflows/${segment(word)}/review` };
        }
        if (values.raw) {
          if (id !== undefined) return usage(io, 'workflow --raw takes one workflow ID');
          return { path: `workflows/${segment(word)}/source` };
        }
        if (word === 'summary') {
          if (!id) return usage(io, 'workflow summary requires a workflow ID');
          return { path: `workflows/${segment(id)}`, workflow: 'summary' };
        }
        if (word === 'inspect') {
          if (!io.env[CHAT_ID_ENV] || !id)
            return usage(io, 'workflow inspect requires a chat and an attached JSON filename');
          return { method: 'POST', path: 'workflows/inspect-attachment', body: { filename: id } };
        }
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
        return fail(io, {
          code: 'INVALID',
          reason: 'STDIN_NOT_JSON',
          message: 'Standard input is not JSON. ' + message(error),
        });
      }
      if (command === 'profile') {
        if (!value || typeof value !== 'object' || Array.isArray(value))
          return fail(io, {
            code: 'INVALID',
            reason: 'PROFILE_VALUES_TYPE',
            message: 'The plugin configuration profile must be a JSON object.',
          });
        // Always set `withoutSecrets`, even if the input disables it. The engine then rejects secret values, which
        // keeps tokens out of the model and the conversation log.
        return save('profiles', id, { ...value, withoutSecrets: true });
      }
      if (word === 'validate')
        return { method: 'POST', path: 'workflows/validate', body: { definition: value }, workflow: 'validate' };
      return { ...save('workflows', id, { definition: value, strict: true }), workflow: 'save' };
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
  return { method: 'POST', path: `workflows/${segment(id)}/trigger`, body: { input, trigger: values.trigger } };
}

function declaration(command: 'ask' | 'done'): Command {
  return {
    async request({ io, runId }) {
      if (!runId)
        return fail(io, {
          code: 'INVALID',
          reason: 'NODE_REQUIRED',
          message: command + ' only works inside a node (' + RUN_ID_ENV + ' is not set).',
        });
      const body: DoneRequest | undefined = command === 'done' ? { result: await stdin(io) } : undefined;
      return { method: 'POST', path: `runs/${segment(runId)}/${command}`, body };
    },
  };
}

const commands: Record<string, Command> = {
  help: { max: 2, request: help },
  agents: list('agents'),
  context: { flags: contextFlags, request: context },
  workflows: list('workflows'),
  workflow: editor('workflow'),
  plugins: {
    max: 1,
    flags: ['summary'],
    request: ({ values, args: [selector] }) => ({ path: 'plugins', plugins: { selector, summary: values.summary } }),
  },
  profiles: list('profiles'),
  profile: editor('profile'),
  tasks: list('tasks', 'workflow', 'status'),
  task: { max: 1, flags: ['events', 'after', 'limit', 'result', 'round', 'history'], request: task },
  trigger: { max: 1, flags: ['input', 'trigger'], request: trigger },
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
  if (values.help) return help({ io, args: command && command !== 'help' ? [command, ...args] : args, values });
  if (values.version) {
    io.stdout(JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version + '\n');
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

async function call(io: Io, { method = 'GET', path, body, workflow, plugins }: Request) {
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
    return fail(
      io,
      {
        code: 'UNAVAILABLE',
        reason: 'ENGINE_OFFLINE',
        message: 'The yes-chef app is not running (no answer at ' + base + ').',
      },
      2,
    );
  }
  function invalidResponse() {
    return fail(io, {
      code: 'BAD_RESPONSE',
      reason: 'INVALID_RESPONSE',
      message:
        'Unexpected answer from ' + base + ' (HTTP ' + response.status + '). Check that this is the yes-chef app.',
    });
  }
  let result: unknown;
  let exit = 0;
  try {
    result = JSON.parse(text);
    if (!response.ok) {
      const error = (result as { error?: Failure } | null)?.error;
      if (typeof error?.code !== 'string' || typeof error.reason !== 'string' || typeof error.message !== 'string')
        return invalidResponse();
      return fail(io, error);
    }
    if (workflow === 'validate') {
      const { errors, warnings } = result as WorkflowIssues;
      if (!Array.isArray(errors) || !Array.isArray(warnings)) return invalidResponse();
      result = { errors, warnings };
      if (errors.length) exit = 1;
    } else if (workflow) {
      const detail = result as WorkflowDetail;
      if (typeof detail.id !== 'string' || !detail.id) return invalidResponse();
      result = workflow === 'save' ? { id: detail.id } : workflowSummary(detail);
    } else if (plugins?.summary || plugins?.selector !== undefined) {
      if (!Array.isArray(result)) return invalidResponse();
      result = selectPlugins(result, plugins);
    }
  } catch {
    return invalidResponse();
  }
  io.stdout(pretty(result));
  return exit;
}
