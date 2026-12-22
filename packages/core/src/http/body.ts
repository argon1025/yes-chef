import { MAX_ATTACHMENT_BYTES } from '@yes-chef/workflow';
import type { Context } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { z } from 'zod';
import type { JsonObject, JsonValue } from '../api-types.js';
import type { RequestOrigin } from '../engine/types.js';
import { CoreError, diagnostic, type Upload } from '../engine/types.js';
import { isObject } from '../json.js';
import { BadRequest } from './errors.js';

// The JSON decoder guarantees the format of values. The input schema and workflow rules are validated by the
// engine.
export const object = z.custom<JsonObject>(isObject, 'must be a JSON object.');
export const text = z.string('must be a string.');
export const flag = z.boolean('must be true or false.');
export const value = z.custom<JsonValue>((v) => v !== undefined, 'is required.');

export async function body<T>(c: Context, schema: z.ZodType<T>): Promise<T> {
  return parse(await c.req.text(), schema);
}

const tooLarge = () =>
  new CoreError(
    'INVALID',
    diagnostic('ATTACHMENTS_TOO_LARGE', 'The attached files exceed the size limit.', {
      megabytes: MAX_ATTACHMENT_BYTES / 1024 / 1024,
    }),
  );

/** Reject oversized uploads before buffering them. The margin covers the text and the form encoding. */
export const uploadLimit = bodyLimit({
  maxSize: MAX_ATTACHMENT_BYTES + 5 * 1024 * 1024,
  onError() {
    throw tooLarge();
  },
});

/**
 * Accept JSON, or a form with the same JSON in `body` and the attached files in `files`. Sending both in one request
 * leaves no uploads to clean up when the user never sends the message.
 */
export async function bodyWithFiles<T>(
  c: Context,
  schema: z.ZodType<T>,
): Promise<{ data: T; uploads: [] | [Upload[]] }> {
  if (!c.req.header('content-type')?.startsWith('multipart/form-data')) {
    return { data: await body(c, schema), uploads: [] };
  }
  const form = await c.req.formData().catch(() => {
    throw new BadRequest('The request form is not valid.');
  });
  const json = form.get('body');
  if (typeof json !== 'string') throw new BadRequest('The request form must include a body field.');
  const data = parse(json, schema);
  const files = form.getAll('files').filter((file) => typeof file !== 'string');
  if (files.reduce((sum, file) => sum + file.size, 0) > MAX_ATTACHMENT_BYTES) throw tooLarge();
  const uploads = await Promise.all(
    files.map(async (file) => ({ name: file.name, data: new Uint8Array(await file.arrayBuffer()) })),
  );
  return { data, uploads: uploads.length ? [uploads] : [] };
}

function parse<T>(json: string, schema: z.ZodType<T>): T {
  let raw: unknown;
  try {
    raw = JSON.parse(json);
  } catch {
    throw new BadRequest('The request body is not valid JSON.');
  }
  if (!isObject(raw)) throw new BadRequest('The request body must be a JSON object.');
  const result = schema.safeParse(raw);
  if (result.success) return result.data;
  const { path, message } = result.error.issues[0]!;
  throw new BadRequest(`Request body field ${String(path[0])} ${message}`);
}

export function originOf(c: Context): [] | [RequestOrigin] {
  const chat = c.req.header('X-Yes-Chef-Chat')?.trim();
  return chat ? [{ chat }] : [];
}
