import type { Binding } from '../workflow/types.js';
import type { JsonSchema, JsonValue } from '../json.js';

interface NodeStartInfo {
  workflow: string;
  node: string;
  input: JsonValue;
  /**
   * Result of the most recently completed node. Skips earlier runs of this node and nodes that produce no result,
   * such as conditions and plugins without an output schema. Omitted if there is none.
   */
  previous?: { node: string; result: JsonValue };
  outputSchema?: JsonSchema;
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

const cli = 'Use the `yes_chef` tool if available, otherwise Bash.';
const listSubmission = 'Send a JSON array of {id, title, data} or [] to `yes-chef done` on stdin.';

/** Stable across UI languages and workflow edits. User content stays in the original language. */
export const prompts = {
  system({ a2uiSnippet }: { a2uiSnippet?: string }) {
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
    );
  },

  nodeStart(info: NodeStartInfo) {
    return sections(
      `Workflow: ${info.workflow}\nNode: ${info.node}`,
      `## Input\n\n${formatValue(info.input)}`,
      info.previous && `## Previous result from "${info.previous.node}"\n\n${formatValue(info.previous.result)}`,
      info.outputSchema ? `## Output schema\n\n${jsonBlock(info.outputSchema)}` : 'Output: plain text',
      `## Your job\n\n${info.prompt}`,
    );
  },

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
