import { buildConfig, nodeCli, workflowExamples } from './build-config.generated.js';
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
    summary: 'Available agents, model IDs, reasoning efforts, permissions and capabilities.',
    detail:
      'Check status, models[].id, models[].efforts and permissionModes[].id. Set effort only to a listed level for that model or omit it for the CLI default. Omitting permission on an agent node uses nodeDefaultPermission, which can allow tools without approval.',
  },
  { usage: 'workflows', summary: 'List workflows.' },
  {
    usage: 'workflow <id> [--raw]',
    summary: 'Read a definition, errors and warnings.',
    detail:
      'Any validation error blocks all new tasks and list fetches for this workflow. Inspect errors[].node or errors[].trigger and the field path. Keep IDs to preserve history. Use one start mode per trigger. Use list for manual item selection and a separate cron for scheduled checks. Saving a corrected Cron trigger registers its schedule. If WORKFLOW_UNREADABLE prevents loading, --raw returns { id, source } with the original workflow.json text. Recover only clear intent, validate and save to the same ID when authorized.',
  },
  {
    usage: 'workflow schema',
    summary: 'Show the workflow JSON Schema.',
    detail:
      'Agents can read and write files directly when permitted. In prompt.template use {{$workflow.shared}} for shared files and {{$task.workspace}} for this task. File plugin restrictions apply only to the plugin. Define output schemas on agent and compose nodes. A review node needs one normal exit and one repeat edge to an earlier step. It produces no value. Each pass must satisfy the same schema. Use compose to build a new value across nodes and rounds. Mark individual file objects, including array items.',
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
      'Check with yes-chef workflow validate first. Send only the full definition on stdin. Omit the ID to create a workflow. Supplying an ID replaces that existing workflow for new tasks. Saving registers cron triggers in the running app’s local time. Resuming or rerunning a node uses the workflow saved at task creation.',
  },
  {
    usage: 'plugins [id|use] [--summary]',
    summary: 'Installed nodes, sources and profile schemas. Use --summary to list IDs without schemas.',
    detail:
      'Pass a plugin ID for its full schema or one use ID (for example chef-core/notify) for a single node or source and its profile types.',
  },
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
    usage: 'trigger <workflow id> [--trigger <trigger id>] [--input <text>]',
    summary: 'Start a real task via a CLI trigger.',
    detail:
      'Use --trigger to select a CLI trigger by ID. It is required when multiple CLI triggers are available. Input is JSON or text via --input or stdin. This runs the workflow even for test input. To check a definition without side effects, use yes-chef workflow validate.',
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
  if (assistant && (topic === 'ask' || topic === 'done')) {
    lines.push(
      '',
      'Workflow design: a single agent node can ask a question and continue in the same session. The app supplies the node protocol at run time. Declare ask and end with a question. Declare done with the result after the answer. These commands only work inside a running node. For fixed fields use a compose node.',
    );
  }
  if (!inRun && topic.startsWith('workflow ')) {
    const example = Object.entries(workflowExamples).find(([key]) => topic === 'workflow ' + key)?.[1];
    if (example) lines.push('', example.guide, JSON.stringify(example.definition));
  }
  if (!inRun && topic === 'workflow') {
    lines.push(
      '',
      'One agent can ask and resume mid-task. Use compose for fixed fields and review for approval. To continue an earlier agent session use "session":{"mode":"continue","from":"draft"}. Prefer an explicit end on each path. A leaf also succeeds implicitly.',
      'For plugins check yes-chef plugins <use> and, if required, yes-chef profiles. Inputs use a reference "draft", a literal {"value":"Hello"} or a template {"template":"Report: {{draft}}"}.',
      'Workflow examples. Use only the steps requested. Replace placeholders with available agent and model IDs.',
      ...Object.entries(workflowExamples).flatMap(([key, { guide, definition }]) =>
        assistant ? [`  yes-chef help workflow ${key}  ${guide}`] : ['', guide, JSON.stringify(definition)],
      ),
    );
  }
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
