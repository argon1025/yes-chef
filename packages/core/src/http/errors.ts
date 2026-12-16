import type { Context } from 'hono';
import type { ApiError, ApiErrorCode, Issue, Diagnostic } from '../api-types.js';
import { CoreError } from '../engine/types.js';

/** Throws if it cannot read the request body or query. Returns a 400 error. */
export class BadRequest extends Error {}

const ENGINE_STATUS = {
  NOT_FOUND: 404,
  INVALID: 422,
  CONFLICT: 409,
  FORBIDDEN: 403,
  FAILED: 500,
} as const satisfies Record<CoreError['code'], number>;

export function apiError(code: ApiErrorCode, { code: reason, ...detail }: Diagnostic, issues?: Issue[]): ApiError {
  return { error: { code, reason, ...detail, ...(issues ? { issues } : {}) } };
}

export function notFound(c: Context) {
  return c.json(apiError('NOT_FOUND', { code: 'ROUTE_NOT_FOUND', message: 'Route not found.' }), 404);
}

/** Converts errors thrown in the route to an `ApiError` response. */
export function handleError(error: Error, c: Context) {
  if (error instanceof CoreError) {
    return c.json(apiError(error.code, error.diagnostic, error.issues), ENGINE_STATUS[error.code]);
  }
  if (error instanceof BadRequest) {
    return c.json(apiError('INVALID', { code: 'BAD_REQUEST', message: error.message }), 400);
  }
  // Unexpected errors are logged only for debugging. Stack traces are retained here.
  console.error(error);
  return c.json(apiError('INTERNAL', { code: 'INTERNAL_ERROR', message: error.message }), 500);
}
