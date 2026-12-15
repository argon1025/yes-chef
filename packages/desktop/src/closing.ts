import type { MessageBoxOptions } from 'electron';
import type { Texts } from './texts.js';

export function closePrompt(count: number, texts: Texts['close']): MessageBoxOptions | null {
  if (count === 0) return null;
  return {
    type: 'warning',
    message: texts.message(count),
    detail: texts.detail,
    buttons: [texts.quit, texts.cancel],
    // Default buttons and window close are set to cancel to prevent accidental exit with Enter or Esc.
    defaultId: 1,
    cancelId: 1,
    noLink: true,
  };
}

export function settleWithin(promise: Promise<unknown>, ms: number): Promise<'done' | 'failed' | 'timeout'> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve('timeout'), ms);
    promise
      .then(
        () => resolve('done'),
        () => resolve('failed'),
      )
      .finally(() => clearTimeout(timer));
  });
}
