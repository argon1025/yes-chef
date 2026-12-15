import { QueryClientProvider, type QueryClient } from '@tanstack/react-query';
import { render, type RenderOptions } from '@testing-library/react';
import type { ReactElement, ReactNode } from 'react';

/** Passed as the `wrapper` to `renderHook`. */
export function withClient(client: QueryClient) {
  return function Wrapper({ children }: { children: ReactNode }) {
    return (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    );
  };
}

/** Wraps the React Query client. */
export function renderWithClient(
  ui: ReactElement,
  client: QueryClient,
  options?: Omit<RenderOptions, 'wrapper'>,
) {
  return render(ui, { wrapper: withClient(client), ...options });
}
