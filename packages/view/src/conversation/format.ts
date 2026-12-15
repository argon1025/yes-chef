/** A short text and order displayed in the task conversation */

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
