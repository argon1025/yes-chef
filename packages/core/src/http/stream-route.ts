import type { Hono } from 'hono';
import { streamSSE } from 'hono/streaming';
import type { EngineApi } from '../engine/types.js';

/** The interval at which a proxy or browser sends a comment to keep idle connections alive. */
const HEARTBEAT_MS = 15_000;

/**
 * `GET /api/stream`: The workflow engine's `StreamEvent` is streamed via Server-Sent Events (SSE). Without an
 * event name, the browser receives all messages through a single `onmessage`, with the event type determined by
 * the JSON's `type` field.
 */
export function registerStreamRoute(app: Hono, engine: Pick<EngineApi, 'subscribe'>) {
  app.get('/api/stream', (c) =>
    streamSSE(c, async (stream) => {
      // Must occur before the first await. Cancels the subscription immediately upon receiving a response to avoid
      // missing terminated connections.
      const closed = new Promise<void>((resolve) => stream.onAbort(resolve));
      const unsubscribe = engine.subscribe((event) => {
        void stream.writeSSE({ data: JSON.stringify(event) });
      });
      const heartbeat = setInterval(() => {
        void stream.write(': heartbeat\n\n');
      }, HEARTBEAT_MS);
      try {
        // A comment indicating subscription completion. The header is sent immediately, so the browser's `onopen`
        // will be triggered shortly thereafter.
        await stream.write(': connected\n\n');
        await closed;
      } finally {
        clearInterval(heartbeat);
        unsubscribe();
      }
    }),
  );
}
