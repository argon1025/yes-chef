import { indexPlugins } from '../../plugins/model';
import { act, renderHook } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { createQueryClient } from '../../api';
import { stubFetch } from '../../test/fetch';
import { withClient } from '../../test/query';
import { workflowDefinition } from '../../test/records';
import { useValidation } from './useValidation';

describe('useValidation', () => {
  it('ignores stale validation responses after an edit while the next check is pending', async () => {
    vi.useFakeTimers();
    const client = createQueryClient();
    const first = Promise.withResolvers<unknown>();
    let count = 0;
    stubFetch({
      'POST /api/workflows/validate': () =>
        ++count === 1 ? first.promise : { errors: [], warnings: [] },
    });
    const plugins = indexPlugins();
    const firstDefinition = workflowDefinition();
    const { result, rerender, unmount } = renderHook(
      (def) => useValidation(def, false, plugins),
      { initialProps: firstDefinition, wrapper: withClient(client) },
    );
    try {
      await act(() => vi.advanceTimersByTimeAsync(300));
      expect(count).toBe(1);
      rerender({ ...firstDefinition, name: '이름 변경' });
      await act(async () => {
        first.resolve({
          errors: [{ code: 'cycle', message: 'Old error' }],
          warnings: [],
        });
        await vi.advanceTimersByTimeAsync(10);
      });
      expect(result.current.checked).toBe(false);
      expect(result.current.errors).toBe(0);
      await act(() => vi.advanceTimersByTimeAsync(300));
      expect(count).toBe(2);
      expect(result.current.checked).toBe(true);
      expect(result.current.errors).toBe(0);
    } finally {
      unmount();
      client.clear();
      vi.useRealTimers();
    }
  });
});
