import type { ApiErrorCode, ChatEvent, ChatRecord } from '@yes-chef/core/api';
import { vi } from 'vitest';

/** The fake fetch request that was received. */
export interface FakeRequest {
  method: string;
  url: string;
  /** The body read as JSON. Undefined if the body is missing. */
  body: unknown;
  /** Names of the files sent with the body. */
  files?: string[];
}

type Reply = Response | unknown;
type Handler = Reply | ((request: FakeRequest) => Reply | Promise<Reply>);

/** JSON response. */
export function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

/** A 204 response with no body. This is the response to a delete request. */
export function noContent(): Response {
  return new Response(null, { status: 204 });
}

/**
 * Return an `ApiError` when the engine rejects a request, e.g. `apiError('INVALID', reason, 422)` for a profile
 * schema mismatch.
 */
export function apiError(
  code: ApiErrorCode,
  message: string,
  status: number,
): Response {
  return json({ error: { code, reason: 'TEST_ERROR', message } }, status);
}

/**
 * Mocks the global `fetch`. The key is a method and path (including query) like `"GET /api/config"`. If the value
 * is not a `Response`, respond with 200 and JSON data. For missing paths, return a 404 `ApiError`. Returns an
 * array of the received requests in order.
 */
export function stubFetch(
  handlers: Record<string, Handler> = {},
): FakeRequest[] {
  const requests: FakeRequest[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const request: FakeRequest = {
        method: init?.method ?? 'GET',
        url: String(input),
        body:
          typeof init?.body === 'string' ? JSON.parse(init.body) : undefined,
      };
      if (init?.body instanceof FormData) {
        request.body = JSON.parse(init.body.get('body') as string);
        request.files = (init.body.getAll('files') as File[]).map(
          (file) => file.name,
        );
      }
      requests.push(request);
      const key = `${request.method} ${request.url}`;
      if (!(key in handlers)) {
        return json(
          {
            error: {
              code: 'NOT_FOUND',
              reason: 'ROUTE_NOT_FOUND',
              message: `Unhandled mock route: ${key}`,
            },
          },
          404,
        );
      }
      const handler = handlers[key];
      const reply: Reply =
        typeof handler === 'function' ? await handler(request) : handler;
      return reply instanceof Response ? reply : json(reply);
    }),
  );
  return requests;
}

/**
 * Stub response for assistant conversation: list (`GET /api/chats`) and conversation records per chat. `events`
 * are event records per chat ID, and records for less active chats are empty. Example: `stubFetch({
 * ...chatRoutes([chat()], { 'c-1': [chatEvent(1, …)] }), … })`
 */
export function chatRoutes(
  chats: readonly ChatRecord[],
  events: Record<string, readonly ChatEvent[]> = {},
): Record<string, Handler> {
  const routes: Record<string, Handler> = { 'GET /api/chats': chats };
  for (const item of chats) {
    const path = `/api/chats/${encodeURIComponent(item.id)}`;
    routes[`GET ${path}`] = item;
    routes[`GET ${path}/events`] = events[item.id] ?? [];
  }
  return routes;
}
