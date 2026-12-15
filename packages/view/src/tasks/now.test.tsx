import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NOW_TICK_MS, useNow } from './now';

const START = Date.parse('2026-12-13T09:00:00.000Z');

describe('useNow', () => {
  beforeEach(() => vi.useFakeTimers({ now: START }));
  afterEach(() => vi.useRealTimers());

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
