import { errorMessage } from '../errors.js';
import { isObject } from '../json.js';
import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { A2uiGenerator, CatalogConfig, InMemoryCatalogProvider, type ResponsePart } from '@a2ui/agent';
import type { TextPart } from '../records.js';
import { A2UI_CATALOG_ID, a2uiCatalog } from './catalog.js';
import type { A2uiProcessor } from './types.js';

/**
 * A2UI v1.0 base component catalog. Located in files within `@a2ui/web_core` and accessed via path since it's not
 * exported.
 */
const BASIC_CATALOG = join('src', 'v1_0', 'schemas', 'catalogs', 'basic', 'catalog.json');

/** A2UI block that captures the code wrapper. If no closing tag is present, it extends to the end of the text. */
const BLOCK = /(?:```[^\n]*\n)?(<a2ui>[\s\S]*?(?:<\/a2ui>|$))(?:\n```)?/g;

interface A2uiProcessorOptions {
  /**
   * A2UI base component catalog file. If not found, it is retrieved from within `@a2ui/web_core`. For apps
   * bundled with the workflow engine, the package folder is absent, so a copied file is provided.
   */
  basicCatalogPath?: string;
}

/**
 * Constructs A2UI instructions using base components and yes-chef components, then validates the block structure
 * of the response text. When there are two items in the list, the UI is not bound to the list. instead, each
 * validated component is appended with `@catalogId`.
 */
export function createA2uiProcessor(options: A2uiProcessorOptions = {}): A2uiProcessor {
  const basic = CatalogConfig.fromPath(options.basicCatalogPath ?? basicCatalogPath());
  const extra = new CatalogConfig(new InMemoryCatalogProvider(a2uiCatalog() as Record<string, unknown>).load());
  // This is the order in which the screen is rendered, as well as the order in which instructions are applied. It
  // starts by reading the base components.
  const processor = new A2uiGenerator([basic, extra]).createProcessor({
    '1.0': { supportedCatalogIds: [basic.catalog.id, A2UI_CATALOG_ID] },
  });

  const parseAll = (text: string): TextPart[] => processor.parseResponse(text).flatMap(toPart);

  return {
    promptSnippet: processor.promptSnippet,

    parse(text) {
      try {
        return parseAll(text);
      } catch {
        // If any single block is incorrect, the entire process fails, so each block is validated independently.
        return parseBlockByBlock(text, parseAll);
      }
    },
  };
}

/** The response text when A2UI is disabled. If the block is not found, the text is left unchanged. */
export function plainParts(text: string): TextPart[] {
  return text.trim() ? [{ type: 'text', text }] : [];
}

function basicCatalogPath(): string {
  const entry = createRequire(import.meta.url).resolve('@a2ui/web_core');
  // The entry path is {package}/src/index.js
  const path = join(dirname(dirname(entry)), BASIC_CATALOG);
  if (!existsSync(path)) {
    throw new Error(`Could not find the A2UI basic component catalog at ${path}`);
  }
  return path;
}

function parseBlockByBlock(text: string, parseAll: (text: string) => TextPart[]): TextPart[] {
  const parts: TextPart[] = [];
  const pushText = (value: string) => {
    const trimmed = value.trim();
    if (trimmed) parts.push({ type: 'text', text: trimmed });
  };

  let cursor = 0;
  for (const match of text.matchAll(BLOCK)) {
    pushText(text.slice(cursor, match.index));
    cursor = match.index + match[0].length;

    const raw = match[1]!;
    try {
      parts.push(...parseAll(raw));
    } catch (error) {
      parts.push({ type: 'a2ui-error', raw, error: errorMessage(error) });
    }
  }
  pushText(text.slice(cursor));
  return parts;
}

function toPart(part: ResponsePart): TextPart[] {
  if (part.type === 'text') {
    return part.text.trim() ? [{ type: 'text', text: part.text }] : [];
  }
  const messages = part.a2ui.filter(isObject);
  return [{ type: 'a2ui', surfaceId: surfaceIdOf(messages), messages, hasAction: messages.some(hasAction) }];
}

function surfaceIdOf(messages: Record<string, unknown>[]): string {
  for (const message of messages) {
    for (const body of Object.values(message)) {
      if (isObject(body) && typeof body.surfaceId === 'string') {
        return body.surfaceId;
      }
    }
  }
  return 'main';
}

/** Checks whether the component contains any user-interactable actions. */
function hasAction(value: unknown): boolean {
  if (Array.isArray(value)) return value.some(hasAction);
  if (!isObject(value)) return false;
  if ('action' in value && isObject(value.action)) return true;
  return Object.values(value).some(hasAction);
}
