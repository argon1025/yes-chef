import { buildConfig, nodeCli } from './build-config.generated.js';
import { API_URL_ENV, CHAT_HEADER, CHAT_ID_ENV, RUN_ID_ENV, RUN_KIND_ENV } from './constants.js';

interface Entry {
  usage: string;
  summary: string;
  detail?: string;
}

const app: Entry[] = [
  { usage: 'help [command] [subcommand]', summary: 'Show usage and details.' },
  {
    usage: 'agents',
    summary: 'Available agents, model IDs, permissions and capabilities.',
    detail:
      'Check status, models[].id and permissionModes[].id before choosing. Omitting permission on a task node uses nodeDefaultPermission, which can allow tools without approval.',
  },
  { usage: 'workflows', summary: 'List workflows.' },
  { usage: 'workflow <id>', summary: 'Read a definition, errors and warnings.' },
  {
    usage: 'workflow schema',
    summary: 'Show the workflow JSON Schema.',
    detail:
      'Define output schemas on agent and compose nodes. A review node needs one normal exit and one repeat edge to an earlier step. It produces no value. Each pass must satisfy the same schema. Use compose to build a new value from any completed nodes or rounds, with or without review. Mark individual file objects as in the example, including array items.',
  },
  {
    usage: 'workflow validate < workflow.json',
    summary: 'Check a definition without saving or running.',
    detail:
      'Send the definition itself as JSON on stdin. Errors exit 1. Warnings may block execution. Check models and permissions with yes-chef agents. Validation alone cannot confirm availability.',
  },
  {
    usage: 'workflow save [<id>] < workflow.json',
    summary: 'Create or replace a workflow.',
    detail:
      'Check with yes-chef workflow validate first. Send only the full definition on stdin. Omit the ID to create a workflow. Supplying an ID replaces that existing workflow for new tasks. Resuming or rerunning a node uses the workflow saved at task creation.',
  },
  { usage: 'plugins', summary: 'Installed nodes, sources and profile schemas.' },
  { usage: 'profiles', summary: 'Saved profiles with secret names only.' },
  {
    usage: 'profile save [<id>] < profile.json',
    summary: 'Create or update a profile without secrets.',
    detail:
      'Create with {"plugin":"…","type":"…","name":"…","values":{…}}. Update with name and/or values. Supplying values replaces all non-secret fields. Preserve the others from yes-chef profiles. Omit password fields. Existing secrets are retained. Users enter missing secrets in the app before the source or node can run.',
  },
  { usage: 'tasks [--workflow <id>] [--status <status>]', summary: 'List tasks, newest first.' },
  { usage: 'task <id>', summary: 'Read task state, results and runs.' },
  { usage: 'task <id> --events [--after <seq>] [--limit <n>]', summary: 'Read conversation and progress events.' },
  {
    usage: 'trigger <workflow id> [--input <text>]',
    summary: 'Start a real task via a CLI trigger.',
    detail:
      'Input is JSON or text via --input or stdin. This runs the workflow even for test input. To check a definition without side effects, use yes-chef workflow validate.',
  },
];

const options = `Options:
  -h, --help     Show help
  --version      Show the version

Environment:
  ${API_URL_ENV}   API address (default: http://127.0.0.1:<port>, the port from config.json or ${buildConfig.apiPort})
  ${RUN_ID_ENV}    Active run ID
  ${RUN_KIND_ENV}  Run kind (task or list)
  ${CHAT_ID_ENV}   Assistant conversation ID sent as ${CHAT_HEADER}

Results are JSON on stdout. Errors go to stderr.
Exit codes: 0 ok, 1 error, 2 app not running, 64 usage error.`;

export function helpText(env: Record<string, string | undefined>, topic = '') {
  const inRun = !!env[RUN_ID_ENV];
  const assistant = !inRun && !!env[CHAT_ID_ENV];
  const list = inRun && env[RUN_KIND_ENV] === 'list';
  const lines = ['Usage: yes-chef <command> [options]'];
  function section(title: string, entries: Entry[]) {
    const selected = entries.filter(({ usage }) => !topic || usage === topic || usage.startsWith(topic + ' '));
    if (!selected.length) return;
    lines.push('', title);
    for (const { usage, summary, detail } of selected) {
      lines.push(`  ${usage}  ${summary}`);
      if (topic && detail) lines.push(`    ${detail}`);
    }
  }
  if (!inRun) section('Commands:', app);
  if (!assistant) {
    const commands = list ? nodeCli.list : nodeCli.task;
    const entries = commands
      .filter(({ args }) => inRun || args[0] !== 'help')
      .map((item) => ({
        usage: item.args.join(' '),
        summary: item.summary + (item.access === 'approval' ? ' (may require approval)' : ''),
        detail: 'detail' in item ? item.detail : undefined,
      }));
    section(list ? 'Trigger list commands:' : 'Workflow node commands:', entries);
  }
  if (lines.length === 1) return undefined;
  if (!inRun && !assistant && !topic) lines.push('', options);
  return lines.join('\n') + '\n';
}
