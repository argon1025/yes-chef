import { errorMessage } from './errors.js';

export type JsonValue = null | boolean | number | string | JsonValue[] | { [key: string]: JsonValue };

export type JsonSchema = Record<string, unknown>;

export type JsonObject = Record<string, JsonValue>;
export type Fields = Record<string, unknown>;

export function isObject(value: unknown): value is Fields {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function pointerParts(pointer: string): string[] {
  return pointer
    .split('/')
    .slice(1)
    .map((key) => key.replaceAll('~1', '/').replaceAll('~0', '~'));
}

/** Only removes values that are omitted in JSON. Preserves keys like 0, false, null, and __proto__. */
export function defined<T extends object>(value: T): T {
  return Object.fromEntries(Object.entries(value).filter(([, x]) => x !== undefined)) as T;
}

/**
 * Used when inserting a value into a text context. Leaves text unchanged and converts the rest to a single-line
 * JSON.
 */
export function toText(value: JsonValue): string {
  return typeof value === 'string' ? value : JSON.stringify(value);
}

export function parseJson(text: string): { value: JsonValue } | { error: string } {
  try {
    return { value: JSON.parse(text) as JsonValue };
  } catch (error) {
    return { error: errorMessage(error) };
  }
}

// Windows editors may append a BOM that JSON.parse cannot read.
export function parseObject(text: string, file: string): { value: Fields } | { error: string } {
  const parsed = parseJson(text.replace(/^\uFEFF/, ''));
  if ('error' in parsed) return { error: `Invalid JSON in ${file}: ${parsed.error}` };
  return isObject(parsed.value) ? { value: parsed.value } : { error: `The root of ${file} must be an object.` };
}

export function sameValue(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) {
    return false;
  }
  if (Array.isArray(a)) return Array.isArray(b) && a.length === b.length && a.every((x, i) => sameValue(x, b[i]));
  if (!isObject(a) || !isObject(b)) return false;
  const keys = Object.keys(a);
  return (
    keys.length === Object.keys(b).length && keys.every((key) => Object.hasOwn(b, key) && sameValue(a[key], b[key]))
  );
}
