import type { Context } from 'hono';
import type { ApiError, ApiErrorCode, Issue } from '../api-types.js';
import { EngineError } from '../engine/types.js';

/** Throws if it cannot read the request body or query. Returns a 400 error. */
export class BadRequest extends Error {}

const ENGINE_STATUS = { NOT_FOUND: 404, INVALID: 422, CONFLICT: 409, FORBIDDEN: 403 } as const satisfies Record<
  EngineError['code'],
  number
>;

export function apiError(code: ApiErrorCode, message: string, issues?: Issue[]): ApiError {
  return { error: { code, message, ...(issues ? { issues } : {}) } };
}

export function notFound(c: Context) {
  return c.json(apiError('NOT_FOUND', 'Route not found.'), 404);
}

/** Converts errors thrown in the route to an `ApiError` response. */
export function handleError(error: Error, c: Context) {
  if (error instanceof EngineError) {
    return c.json(apiError(error.code, error.message, error.issues), ENGINE_STATUS[error.code]);
  }
  if (error instanceof BadRequest) {
    return c.json(apiError('INVALID', error.message), 400);
  }
  // Unexpected errors are logged only for debugging. Stack traces are retained here.
  console.error(error);
  return c.json(apiError('INTERNAL', error.message), 500);
}
