import { isObject, toText, type JsonValue } from '../json.js';
import { localMinute } from './local-time.js';

const TITLE_LIMIT = 120;

export function initialTitle(workflow: { id: string; name: string }, createdAt: Date): string {
  const name = oneLine(workflow.name);
  return `${name === '' ? workflow.id : name} ${localMinute(createdAt)}`;
}

export function cleanTitle(text: string): string {
  return oneLine(text, TITLE_LIMIT);
}

export function titleUpdate(patch: unknown): string | null {
  if (!isObject(patch)) {
    throw new TypeError('Pass task updates as a { title } object.');
  }
  const { title } = patch;
  if (title === undefined) return null;
  if (typeof title !== 'string') {
    throw new TypeError('Task title must be a string.');
  }
  return cleanTitle(title) || null;
}

export function inputText(value: JsonValue | undefined): string {
  return value == null ? '' : toText(value);
}

// Splits by UTF-16 code units to prevent emoji corruption. Each character takes at most two units.
export function oneLine(text: string, limit = Infinity) {
  const flat = text.replace(/\s+/g, ' ').trim();
  if (flat.length <= limit) return flat;
  return Array.from(flat.slice(0, limit * 2))
    .slice(0, limit)
    .join('')
    .trimEnd();
}
