import { Hono } from 'hono';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { StreamEvent, TaskRecord } from '../api-types.js';
import { registerStreamRoute } from './stream-route.js';

const TASK: TaskRecord = {
  id: 't1',
  workflow: 'pr-review',
  title: 'PR 123',
  trigger: { id: 'manual', on: 'manual' },
  input: 'PR 123',
  status: 'running',
  current: null,
  createdAt: '2026-12-11T00:00:00.000Z',
  updatedAt: '2026-12-11T00:00:00.000Z',
};

/**
 * A fake workflow engine that sends events to subscribed nodes and confirms whether the subscription has been
 * canceled.
 */
function setup() {
  const listeners = new Set<(event: StreamEvent) => void>();
  const unsubscribe = vi.fn();
  const app = new Hono();
  registerStreamRoute(app, {
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
        unsubscribe();
      };
    },
  });
  const emit = (event: StreamEvent) => {
    for (const listener of listeners) listener(event);
  };
  return { app, emit, unsubscribe, listeners };
}

/** Opens a stream to collect received data until the target text is found. */
async function open(app: Hono) {
  const response = await app.request('/api/stream');
  const reader = response.body!.getReader();
  const decoder = new TextDecoder();
  let received = '';
  return {
    response,
    received: () => received,
    async readUntil(marker: string) {
      while (!received.includes(marker)) {
        const { done, value } = await reader.read();
        if (done) throw new Error(`Stream ended before ${marker}.`);
        received += decoder.decode(value, { stream: true });
      }
    },
    /** Messages sent with a `data:` line. Comments are stripped out. */
    messages: () =>
      received
        .split('\n\n')
        .filter((frame) => !frame.startsWith(':') && frame !== '')
        .map((frame) => frame.split('\n')),
    close: () => reader.cancel(),
  };
}

afterEach(() => {
  vi.useRealTimers();
});

describe('GET /api/stream', () => {
  it('sends SSE message with JSON in data without event name to workflow engine', async () => {
    const { app, emit } = setup();
    const stream = await open(app);
    await stream.readUntil(': connected');

    emit({ type: 'task', task: TASK });
    emit({ type: 'workflows' });
    await stream.readUntil('"workflows"');
    await stream.close();

    expect(stream.response.headers.get('content-type')).toContain(
      'text/event-stream',
    );
    expect(stream.messages()).toEqual([
      [`data: ${JSON.stringify({ type: 'task', task: TASK })}`],
      [`data: ${JSON.stringify({ type: 'workflows' })}`],
    ]);
  });

  it('sends values with line breaks as a single data line', async () => {
    const { app, emit } = setup();
    const stream = await open(app);
    await stream.readUntil(': connected');

    emit({
      type: 'task',
      task: { ...TASK, title: 'First line\nSecond line\r\n' },
    });
    await stream.readUntil('Second line');
    await stream.close();

    const [message] = stream.messages();
    expect(message).toHaveLength(1);
    expect(JSON.parse(message![0]!.slice('data: '.length))).toMatchObject({
      task: { title: 'First line\nSecond line\r\n' },
    });
  });

  it('sends comments every 15 seconds to maintain connection during idle', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    const { app, emit } = setup();
    const stream = await open(app);
    await stream.readUntil(': connected');

    vi.advanceTimersByTime(14_999);
    emit({ type: 'workflows' });
    await stream.readUntil('"workflows"');
    const beforeHeartbeat = stream.received();
    vi.advanceTimersByTime(1);
    await stream.readUntil(': heartbeat');
    vi.advanceTimersByTime(15_000);
    await stream.readUntil(': heartbeat\n\n: heartbeat');
    await stream.close();

    expect(beforeHeartbeat).not.toContain('heartbeat');
  });

  it('cancels subscription and stops comment timer when client disconnects', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    const { app, unsubscribe, listeners } = setup();
    const stream = await open(app);
    await stream.readUntil(': connected');
    expect(listeners.size).toBe(1);

    await stream.close();

    await vi.waitFor(() => expect(unsubscribe).toHaveBeenCalledOnce());
    expect(listeners.size).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
  });
});
