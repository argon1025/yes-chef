import { afterEach, describe, expect, it, vi } from 'vitest';
import { closePrompt, settleWithin } from './closing.js';
import { textsFor } from './texts.js';

describe('closePrompt', () => {
  it('does not ask when no node is interruptible', () => {
    expect(closePrompt(0, textsFor('ko').close)).toBeNull();
  });

  it('notifies of interruptible node count and asks to end or cancel. Default buttons and closing window are cancel', () => {
    const texts = textsFor('ko').close;
    const prompt = closePrompt(2, texts)!;

    expect(prompt.message).toBe(texts.message(2));
    expect(prompt.detail).toBe(texts.detail);
    expect(prompt.buttons).toEqual(['종료', '취소']);
    expect(prompt.defaultId).toBe(1);
    expect(prompt.cancelId).toBe(1);
  });
});

describe('settleWithin', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('is done if completes within time', async () => {
    expect(await settleWithin(Promise.resolve(), 1000)).toBe('done');
  });

  it('is failed without throwing error', async () => {
    expect(
      await settleWithin(Promise.reject(new Error('shutdown failed')), 1000),
    ).toBe('failed');
  });

  it('is timeout if does not complete within time', async () => {
    vi.useFakeTimers();
    const result = settleWithin(new Promise(() => undefined), 5000);
    await vi.advanceTimersByTimeAsync(5000);
    expect(await result).toBe('timeout');
  });
});
