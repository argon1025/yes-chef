import type { MiddlewareHandler } from 'hono';
import { apiError } from './errors.js';

export interface OriginGuardOptions {
  /**
   * If the OS assigns a port at startup, pass a function that returns the bound port for each request.
   */
  port: number | (() => number);
  /** Allow other local ports in development because the UI runs on a separate port. */
  dev?: boolean;
}

const LOCAL_ANY_PORT = /^(127\.0\.0\.1|localhost)(:\d+)?$/;
const HTTP = 'http://';

/**
 * Limit access to the local UI and CLI. This API has no separate authentication layer.
 * - Host retains the original domain even when it resolves to 127.0.0.1.
 * - Browsers send Origin on cross-site requests. CLI clients and scripts may omit it.
 */
export function originGuard(options: OriginGuardOptions): MiddlewareHandler {
  const { port } = options;
  const portNow = typeof port === 'function' ? port : () => port;
  const isLocal = options.dev
    ? (host: string) => LOCAL_ANY_PORT.test(host)
    : (host: string) => host === `127.0.0.1:${portNow()}` || host === `localhost:${portNow()}`;

  return async (c, next) => {
    const host = c.req.header('host');
    const origin = c.req.header('origin');
    const allowed =
      host !== undefined &&
      isLocal(host) &&
      (origin === undefined || (origin.startsWith(HTTP) && isLocal(origin.slice(HTTP.length))));

    if (!allowed) {
      return c.json(
        apiError('FORBIDDEN_ORIGIN', {
          code: 'LOCAL_ONLY',
          message: 'Only requests from the local yes-chef UI or CLI are allowed.',
        }),
        403,
      );
    }
    await next();
  };
}
