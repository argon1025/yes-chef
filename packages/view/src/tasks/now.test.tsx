import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NOW_TICK_MS, useNow, useToday } from './now';

const START = Date.parse('2026-12-13T09:00:00.000Z');

describe('useNow', () => {
  beforeEach(() => vi.useFakeTimers({ now: START }));
  afterEach(() => vi.useRealTimers());

  it('advances the local calendar at midnight on the shared timer', () => {
    vi.setSystemTime(new Date(2026, 11, 31, 23, 59, 59));
    const { result } = renderHook(useToday);
    expect(result.current).toBe(new Date(2026, 11, 31).getTime());
    act(() => vi.advanceTimersByTime(NOW_TICK_MS));
    expect(result.current).toBe(new Date(2027, 0, 1).getTime());
  });

  it('uses current time and reads again at defined intervals', () => {
    const { result } = renderHook(() => useNow());
    expect(result.current).toBe(START);

    act(() => vi.advanceTimersByTime(NOW_TICK_MS - 1));
    expect(result.current).toBe(START);

    act(() => vi.advanceTimersByTime(1));
    expect(result.current).toBe(START + NOW_TICK_MS);
  });

  it('keeps a single timer even if multiple users, stops if no one is viewing', () => {
    const first = renderHook(() => useNow());
    const second = renderHook(() => useNow());

    expect(vi.getTimerCount()).toBe(1);

    act(() => vi.advanceTimersByTime(NOW_TICK_MS));
    expect(first.result.current).toBe(second.result.current);

    first.unmount();
    expect(vi.getTimerCount()).toBe(1);
    second.unmount();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('accumulates elapsed time during periods of no viewing and displays it upon next check', () => {
    renderHook(() => useNow()).unmount();
    vi.setSystemTime(START + 10 * NOW_TICK_MS);

    const { result } = renderHook(() => useNow());

    expect(result.current).toBe(START + 10 * NOW_TICK_MS);
  });
});
