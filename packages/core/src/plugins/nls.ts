import { isObject, parseObject, type Fields, type JsonSchema } from '../json.js';
import { LANGUAGES, type Language } from '../languages.js';
import type { NlsMessages, PluginNls } from './types.js';

const NLS_FILE = 'package.nls.json';

export const NLS_HINT = `To localize a string, use "%key%" as the entire value and define it in package.nls.json and package.nls.{${LANGUAGES.join('|')}}.json.`;

const KEY_PATTERN = /^%([\w.-]+)%$/;

type Translate = (text: string) => string;

export function nlsFile(language?: Language): string {
  return language === undefined ? NLS_FILE : `package.nls.${language}.json`;
}

export function parseNls(content: string, file: string): { messages: NlsMessages } | { error: string } {
  const parsed = parseObject(content, file);
  if ('error' in parsed) return parsed;
  const messages = new Map<string, string>();
  const wrong: string[] = [];
  for (const [key, value] of Object.entries(parsed.value)) {
    const message = isObject(value) ? value.message : value;
    if (typeof message !== 'string') wrong.push(JSON.stringify(key));
    else messages.set(key, message);
  }
  if (wrong.length > 0) {
    return { error: `Values in ${file} must be strings or { "message": string } objects: ${wrong.join(', ')}` };
  }
  return { messages };
}

export function translator(nls: PluginNls | undefined, language: Language): Translate {
  return (text) => {
    const key = KEY_PATTERN.exec(text)?.[1];
    if (key === undefined) return text;
    return nls?.[language]?.get(key) ?? nls?.base?.get(key) ?? text;
  };
}

/* ---------- Schema ---------- */

// Only traverses sub-schemas. Actual values like default, enum, examples are preserved from the original.

const SCHEMA_KEYWORDS = new Set([
  'items',
  'additionalItems',
  'additionalProperties',
  'contains',
  'not',
  'if',
  'then',
  'else',
  'propertyNames',
  'unevaluatedProperties',
  'unevaluatedItems',
  'contentSchema',
]);

const SCHEMA_LIST_KEYWORDS = new Set(['prefixItems', 'items', 'allOf', 'anyOf', 'oneOf']);

const SCHEMA_MAP_KEYWORDS = new Set([
  'properties',
  'patternProperties',
  '$defs',
  'definitions',
  'dependentSchemas',
  'dependencies',
]);

function mapEntries(value: Fields, map: (key: string, child: unknown) => unknown): Fields {
  return Object.fromEntries(Object.entries(value).map(([key, child]) => [key, map(key, child)]));
}

function translateNode(schema: unknown, translate: Translate): unknown {
  if (!isObject(schema)) return schema;
  return mapEntries(schema, (key, child) => {
    if (key === 'title' || key === 'description') {
      return typeof child === 'string' ? translate(child) : child;
    }
    if (Array.isArray(child)) {
      return SCHEMA_LIST_KEYWORDS.has(key) ? child.map((item) => translateNode(item, translate)) : child;
    }
    if (SCHEMA_KEYWORDS.has(key)) return translateNode(child, translate);
    if (SCHEMA_MAP_KEYWORDS.has(key) && isObject(child)) {
      return mapEntries(child, (_, sub) => translateNode(sub, translate));
    }
    // Values such as `default`, `const`, `enum`, `examples` are not modified. Validation results must not vary by
    // language.
    return child;
  });
}

export function translateSchema(schema: JsonSchema, translate: Translate): JsonSchema {
  return translateNode(schema, translate) as JsonSchema;
}
