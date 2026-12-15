import { QueryClient } from '@tanstack/react-query';

/**
 * React Query client for the UI. The workflow engine notifies via stream, so query results remain fresh. If the
 * stream is interrupted and reconnected, `stream.ts` is invalidated and re-read.
 */
export function createQueryClient(): QueryClient {
  return new QueryClient({
    defaultOptions: {
      queries: {
        staleTime: Infinity,
        // Retrying the API on the same machine does not help. When the workflow engine restarts, it will notify
        // the stream.
        retry: false,
        refetchOnWindowFocus: false,
      },
    },
  });
}
