import type { Translate } from '../i18n';

/** The key displayed when selecting a value to show in tool input. First checks the previous one */
const SUMMARY_KEYS = ['command', 'file_path', 'path', 'pattern', 'url', 'query', 'description', 'prompt'];

const SUMMARY_MAX = 160;

function oneLine(text: string): string {
  const line = text.replace(/\s+/g, ' ').trim();
  return line.length > SUMMARY_MAX ? `${line.slice(0, SUMMARY_MAX - 1)}…` : line;
}

/** Tool input is presented as a single line. If a representative value exists, use it. otherwise, use JSON */
export function toolSummary(input: unknown): string {
  if (input === undefined || input === null) return '';
  if (typeof input === 'string') return oneLine(input);
  if (typeof input === 'object' && !Array.isArray(input)) {
    const record = input as Record<string, unknown>;
    const key = SUMMARY_KEYS.find((name) => typeof record[name] === 'string');
    if (key) return oneLine(record[key] as string);
  }
  return oneLine(JSON.stringify(input));
}

/** `mcp__tracker__get_issue` → `get_issue` */
export function shortToolName(name: string): string {
  if (!name.startsWith('mcp__')) return name;
  return name.split('__').slice(2).join('__') || name;
}

/** Prefer the operation over an opaque CLI name. Never put stdin or file contents in a group heading. */
export function toolPurpose(t: Translate, name: string, input: unknown) {
  if (!input || typeof input !== 'object') return;
  const { args, description } = input as Record<string, unknown>;
  if (name === 'yes_chef' && Array.isArray(args)) {
    const [command, action]: unknown[] = args;
    switch (command) {
      case 'help':
      case 'ask':
      case 'done':
      case 'context':
      case 'agents':
      case 'plugins':
      case 'profiles':
      case 'trigger':
        return t(`task.tool.${command}`);
      case 'workflow':
        if (action === 'inspect') return t('task.tool.inspect');
        if (action === 'validate' || action === 'save' || action === 'schema' || action === 'summary')
          return t(`task.tool.${action}`);
        return t('task.tool.workflow');
      case 'workflows':
        return t('task.tool.workflow');
      case 'profile':
        if (action === 'save') return t('task.tool.saveProfile');
        return;
      case 'tasks':
      case 'task':
        return t('task.tool.tasks');
    }
  }
  if (typeof description === 'string' && description.trim() && description.length <= 90 && !description.includes('/'))
    return oneLine(description);
}
