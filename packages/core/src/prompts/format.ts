import type { Prompts } from './types.js';
import type { JsonValue } from '../json.js';

export function jsonBlock(value: JsonValue | object): string {
  return `\`\`\`json\n${JSON.stringify(value, null, 2)}\n\`\`\``;
}
export const formatValue = (value: JsonValue) => (typeof value === 'string' ? value : jsonBlock(value));
export const agentNames = (agents: string[], empty: string) => agents.map((id) => `\`${id}\``).join(', ') || empty;
export const targets =
  (title: string): Prompts['chatTargets'] =>
  (workflows) =>
    `${title}\n${workflows.map(({ id, name }) => `- ${name} (ID: ${id})`).join('\n')}`;

function notificationTitle(workflow: string, task: string): string {
  const startsWithWorkflow =
    workflow !== '' &&
    task.startsWith(workflow) &&
    (task.length === workflow.length || /\s/.test(task[workflow.length]!));
  return startsWithWorkflow ? task : `[${workflow}] ${task}`;
}

export function sections(...parts: (string | null | undefined)[]): string {
  return parts.filter(Boolean).join('\n\n');
}

type TaskBody = Record<Parameters<Prompts['notification']>[0], string>;
type ChatBody = Record<Parameters<Prompts['chatNotification']>[0], string>;

// Defines only the body content by language. Title and notification type selection are shared.
export function notices(
  toolFallback: string,
  task: (node: string, tool: string) => TaskBody,
  chat: (tool: string) => ChatBody,
): Pick<Prompts, 'notification' | 'chatNotification'> {
  const withMessage = (kind: string, body: string, message?: string) =>
    kind === 'error' && message ? `${body} ${message}` : body;
  return {
    notification(kind, { workflow, task: name, node, tool, message }) {
      const body = task(node, tool ?? toolFallback)[kind];
      return { title: notificationTitle(workflow, name), body: withMessage(kind, body, message) };
    },
    chatNotification(kind, { chat: title, tool, message }) {
      return { title, body: withMessage(kind, chat(tool ?? toolFallback)[kind], message) };
    },
  };
}
