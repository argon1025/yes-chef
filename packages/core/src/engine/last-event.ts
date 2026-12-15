import { oneLine as clipLine } from './task-title.js';
import { isObject } from '../json.js';
import type { TaskEventBody, TaskLast } from '../records.js';

export const LAST_TEXT_LIMIT = 160;

const KEY_ARGUMENTS = ['file_path', 'path', 'command', 'pattern', 'query', 'url', 'description', 'prompt'] as const;

const DECLARATION = /^yes-chef (?:ask|done)\b/;

interface SummaryContext {
  at: string;
  workspace: string;
}

export function summarizeEvent(body: TaskEventBody, { at, workspace }: SummaryContext): TaskLast | null {
  const summary = (kind: TaskLast['kind'], text: string): TaskLast => ({ kind, text: oneLine(text), at });
  switch (body.kind) {
    case 'text':
      // A2UI snippets have meaning only on the screen, so only text snippets are retained.
      return summary('text', body.parts.flatMap((part) => (part.type === 'text' ? [part.text] : [])).join(' '));
    case 'tool':
      if (isDeclaration(body.input)) return null;
      return summary('tool', toolLine(body.name, body.input, workspace));
    case 'subagent':
      return body.agent.status === 'running' ? summary('subagent', body.agent.title) : null;
    case 'approval-request':
      return summary('approval', body.questions?.[0]?.question ?? toolLine(body.tool, body.input, workspace));
    case 'plugin-start':
      return summary('plugin', body.use);
    case 'user':
      return summary('user', body.display ?? body.text);
    default:
      return null;
  }
}

export const oneLine = (text: string) => clipLine(text, LAST_TEXT_LIMIT);

function toolLine(name: string, input: unknown, workspace: string): string {
  const argument = keyArgument(input);
  return argument === undefined ? name : `${name} ${withinWorkspace(argument, workspace)}`;
}

function keyArgument(input: unknown): string | undefined {
  if (!isObject(input)) return;
  for (const key of KEY_ARGUMENTS) {
    const value = input[key];
    if (typeof value === 'string' && value.trim() !== '') return value;
  }
  return undefined;
}

function isDeclaration(input: unknown): boolean {
  const command = isObject(input) && input.command;
  return typeof command === 'string' && DECLARATION.test(command.trim());
}

function withinWorkspace(value: string, workspace: string): string {
  const base = workspace.replace(/[\\/]+$/, '');
  if (base === '') return value;
  if (value === base) return '.';
  for (const separator of ['/', '\\']) {
    const prefix = base + separator;
    if (value.startsWith(prefix)) return value.slice(prefix.length);
  }
  return value;
}
