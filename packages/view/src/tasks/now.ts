import { useSyncExternalStore } from 'react';

// Live durations and relative timestamps share one clock.
export const NOW_TICK_MS = 1000;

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
const getToday = () => new Date(now).setHours(0, 0, 0, 0);

export function useToday(): number {
  return useSyncExternalStore(subscribe, getToday);
}

/**
 * Current time in milliseconds. The elapsed times share a single timer, updated every `NOW_TICK_MS`. This avoids
 * maintaining a separate timer per row. The timer stops if no view is active.
 */
export function useNow(): number {
  return useSyncExternalStore(subscribe, getNow);
}
