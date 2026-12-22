import { producerSchema, hasFiles, type Binding } from '@yes-chef/workflow';
import type { JsonSchema, JsonValue } from '../json.js';

interface NodeContract {
  workflow: string;
  node: string;
  output?: JsonSchema;
  inLoop?: boolean;
}

interface NodeStartInfo {
  input: JsonValue;
  /**
   * Result of the most recently completed node. Skips earlier runs of this node and nodes that produce no result,
   * such as conditions and plugins without an output schema. Omitted if there is none.
   */
  previous?: { node: string; result: JsonValue; hasFiles?: boolean };
  roundInput?: JsonValue;
  /** Absolute paths of the files sent with the task input. */
  attachments?: string[];
  prompt: string;
}

interface ListStartInfo {
  workflow: string;
  inputSchema?: JsonSchema;
  /** How the trigger maps an item's `data` to the workflow input. Without a mapping, `data` itself is the input. */
  links?: { input?: Binding; inputs?: Record<string, Binding> };
  prompt: string;
}

function jsonBlock(value: JsonValue | object): string {
  return `\`\`\`json\n${JSON.stringify(value)}\n\`\`\``;
}
const formatValue = (value: JsonValue) => (typeof value === 'string' ? value : jsonBlock(value));

function sections(...parts: (string | null | undefined)[]): string {
  return parts.filter(Boolean).join('\n\n');
}

function attachmentText(paths: readonly string[] | undefined) {
  if (!paths?.length) return;
  return sections(
    '## Attached files',
    paths.map((path) => '- ' + path).join('\n'),
    'Open these read-only files with local file tools before you respond. Copy a file before editing it.',
  );
}

function contractText({ workflow, node, output, inLoop }: NodeContract) {
  return sections(
    `Node metadata\n${JSON.stringify({ workflow, node })}`,
    output ? `## Output schema\n\n${jsonBlock(producerSchema(output))}` : 'Output: plain text',
    output && hasFiles(output)
      ? 'For files return a path and optional name. Omit id. Save files wherever the task asks, or in the working directory by default. Relative paths resolve from the working directory. Never write to its output or attachments folders.'
      : undefined,
    inLoop
      ? 'Repeat the complete node task on every round. Feedback identifies what to change. Submit a complete result matching the same output schema, never a patch. Array sizes are governed only by the schema. Use `yes-chef context` for the current round, `yes-chef task --round <n>` for the steps of an earlier round or `yes-chef task --history` for completed results.'
      : undefined,
  );
}

const cli = 'Use the `yes_chef` tool if available, otherwise Bash.';
const listSubmission = 'Send a JSON array of {id, title, data} or [] to `yes-chef done` on stdin.';

/** Stable across UI languages and workflow edits. User content stays in the original language. */
export const prompts = {
  system({ a2uiSnippet, contract }: { a2uiSnippet?: string; contract?: NodeContract }) {
    return sections(
      `Work only on the current yes-chef workflow node. See \`yes-chef help\` for commands. Declare completion or a question via the CLI. ${cli}`,
      a2uiSnippet &&
        `## Showing things on screen (A2UI)

When you ask, report or explain something to the user, you can put an A2UI block in your reply and yes-chef renders it. Use it where a screen is easier to understand than text.

- Questions: show the choices as buttons. When the user clicks one, the choice arrives as a JSON message.
- Reports and explanations: use cards and lists for summaries, comparisons and lists; use the diagram and step-through flow components for structure and flows.
- Answers that fit in a sentence or two stay as text. You can write Markdown before and after a block.
- Subagents do not use A2UI blocks.

${a2uiSnippet}`,
      contract && contractText(contract),
    );
  },

  nodeStart(info: NodeStartInfo) {
    return sections(
      info.prompt,
      info.input !== '' ? `## Input\n${formatValue(info.input)}` : undefined,
      attachmentText(info.attachments),
      info.previous &&
        `## Previous result from ${JSON.stringify(info.previous.node)}\n${formatValue(info.previous.result)}`,
      info.previous?.hasFiles
        ? 'File paths in the previous result are read-only copies. Read them directly with local file tools. The task command returns JSON metadata, not file contents.'
        : undefined,
      info.roundInput === undefined ? undefined : `## Current request\n${formatValue(info.roundInput)}`,
    );
  },

  /** Add the files a user sent to the message they belong to. */
  message: (text: string, attachments?: readonly string[]) => sections(text, attachmentText(attachments)),

  stopReminder:
    'Declare before stopping. Send the result to `yes-chef done` on stdin, or write your question in your reply and run `yes-chef ask`.',
  resume: 'This node was interrupted. Continue your work and declare through the CLI before stopping.',
  toolDenied: 'The user denied this tool use.',
  a2uiFix: (error: string) =>
    `The A2UI block in your last message could not be displayed. Error: ${error} Show the same content again as a valid A2UI block.`,

  listSystem: `Fetch individual items with stable IDs. No user is available. ${listSubmission} ${cli}`,
  listStart(info: ListStartInfo) {
    const input = info.inputSchema ? jsonBlock(info.inputSchema) : 'Plain text';
    return sections(
      `Workflow: ${info.workflow}`,
      info.links
        ? `Map each item's \`data\` to the workflow input (item = data, item.name = data.name).\n\n${jsonBlock(info.links)}\n\n## Workflow input schema\n\n${input}`
        : `## Format of each item's data\n\n${input}`,
      `## The list to fetch\n\n${info.prompt}`,
    );
  },
  listReminder: listSubmission,
  listToolDenied: 'No user is available to approve tools during list collection.',
  listAsk: `A list fetch cannot ask a question. ${listSubmission}`,

  chatSystem: `You are the yes-chef workflow assistant. Start with \`yes-chef help\`. Use the CLI alone for app behavior and data. Ask for missing agent or model choices before saving. Users enter secrets in the app, never in chat. ${cli}`,
  chatTargets(workflows: { id: string; name: string }[]) {
    return 'Selected workflows:\n' + workflows.map(({ id, name }) => `- ${name} (ID: ${id})`).join('\n');
  },
};
