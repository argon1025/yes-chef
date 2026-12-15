import { useSyncExternalStore } from 'react';

/**
 * Interval to re-read the current time. Since duration and relative time are measured in minutes, 30 seconds is
 * sufficient
 */
export const NOW_TICK_MS = 30_000;

const listeners = new Set<() => void>();
let now = Date.now();
let timer: ReturnType<typeof setInterval> | undefined;

function tick(): void {
  now = Date.now();
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  if (timer === undefined) {
    // First records the elapsed time that passed while no one was viewing
    now = Date.now();
    timer = setInterval(tick, NOW_TICK_MS);
  }
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0 && timer !== undefined) {
      clearInterval(timer);
      timer = undefined;
    }
  };
}

const getNow = () => now;

/**
 * Current time in milliseconds. The entire screen shares a single timer, redrawn every `NOW_TICK_MS`. This avoids
 * maintaining a separate timer per card. The timer stops if no view is active.
 */
export function useNow(): number {
  return useSyncExternalStore(subscribe, getNow);
}
