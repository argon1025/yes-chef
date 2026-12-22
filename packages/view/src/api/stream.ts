import type { QueryClient } from '@tanstack/react-query';
import type { Notification, StreamEvent } from '@yes-chef/core/api';
import { create } from 'zustand';
import { applyStreamEvent, invalidate } from './sync';

const FIRST_RETRY_MS = 1_000;
const MAX_RETRY_MS = 30_000;

/** The stream's connection status is `connecting` before the first connection is established. */
export type StreamStatus = 'connecting' | 'connected' | 'reconnecting';

export const useStreamStatus = create<{ status: StreamStatus }>(() => ({ status: 'connecting' }));

function parseEvent(data: unknown): StreamEvent | null {
  if (typeof data !== 'string') return null;
  try {
    const parsed: unknown = JSON.parse(data);
    if (typeof parsed !== 'object' || parsed === null) return null;
    if (typeof (parsed as { type?: unknown }).type !== 'string') return null;
    return parsed as StreamEvent;
  } catch {
    return null;
  }
}

/**
 * Connects to the stream. Returns a function to disconnect. On disconnection, it attempts reconnection
 * exponentially, starting from 1 second and doubling up to 30 seconds, and invalidates all queries. Upon
 * reconnection, it reads missed data from the period between disconnection and reconnection.
 */
export function connectStream(
  client: QueryClient,
  notify: (value: Notification) => void,
  onTasksDeleted?: (ids: string[]) => void,
): () => void {
  let source: EventSource | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let failures = 0;

  const setStatus = (status: StreamStatus) => useStreamStatus.setState({ status });

  const open = () => {
    // Browser auto-reconnection stops if the server responds with an error, so it is manually closed and then
    // reopened.
    const current = new EventSource('/api/stream');
    source = current;
    current.addEventListener('open', () => {
      if (source !== current) return;
      setStatus('connected');
      if (failures) invalidate(client, []);
      failures = 0;
    });
    current.addEventListener('message', (message) => {
      if (source !== current) return;
      const event = parseEvent(message.data);
      if (!event) return;
      if (event.type === 'tasks-deleted') onTasksDeleted?.(event.taskIds);
      const notification = applyStreamEvent(client, event);
      if (notification) notify(notification);
    });
    current.addEventListener('error', () => {
      if (source !== current) return;
      current.close();
      source = null;
      setStatus('reconnecting');
      const delay = Math.min(FIRST_RETRY_MS * 2 ** failures, MAX_RETRY_MS);
      failures += 1;
      timer = setTimeout(open, delay);
    });
  };

  setStatus('connecting');
  open();
  return () => {
    clearTimeout(timer);
    source?.close();
    source = null;
  };
}
