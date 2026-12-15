import type { Context } from 'hono';
import { z } from 'zod';
import type { JsonObject, JsonValue } from '../api-types.js';
import type { RequestOrigin } from '../engine/types.js';
import { isObject } from '../json.js';
import { BadRequest } from './errors.js';

// The JSON decoder guarantees the format of values. The input schema and workflow rules are validated by the
// engine.
export const object = z.custom<JsonObject>(isObject, 'must be a JSON object.');
export const text = z.string('must be a string.');
export const flag = z.boolean('must be true or false.');
export const value = z.custom<JsonValue>((v) => v !== undefined, 'is required.');

export async function body<T>(c: Context, schema: z.ZodType<T>): Promise<T> {
  const raw: unknown = await c.req.json().catch(() => {
    throw new BadRequest('The request body is not valid JSON.');
  });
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
