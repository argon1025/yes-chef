import { Preferences } from '../app/Preferences';
import { act, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { createQueryClient } from '../api';
import { queryKeys } from '../api/keys';
import { renderWithClient } from '../test/query';
import { config } from '../test/records';
import { QUICK_THEMES, useTheme } from './index';

vi.mock(import('./catalog'), async (importOriginal) => {
  const source = await importOriginal();
  return {
    ...source,
    THEMES: [
      ...source.THEMES,
      {
        ...source.THEMES[0],
        id: 'test-only-light',
        scheme: 'light',
        quick: false,
      },
    ] as const,
  };
});

function Consumer() {
  const theme = useTheme();
  return (
    <output>
      {theme.id}/{theme.scheme}
    </output>
  );
}

afterEach(() => {
  delete document.documentElement.dataset.theme;
  delete document.documentElement.dataset.scheme;
  localStorage.removeItem('yes-chef.theme');
});

it('additional skins have independent ID and color mode, and unregistered IDs are displayed with default skin', async () => {
  const client = createQueryClient();
  client.setQueryData(queryKeys.config, config({ theme: 'test-only-light' }));
  const view = renderWithClient(
    <Preferences>
      <Consumer />
    </Preferences>,
    client,
  );
  expect(view.getByText('test-only-light/light')).toBeInTheDocument();
  expect(document.documentElement.dataset.theme).toBe('test-only-light');
  expect(document.documentElement.dataset.scheme).toBe('light');
  expect(localStorage.getItem('yes-chef.theme')).toBe('test-only-light');
  expect(QUICK_THEMES.map((t) => t.id)).not.toContain('test-only-light');

  act(() => {
    client.setQueryData(queryKeys.config, config({ theme: 'missing' }));
  });
  await waitFor(() => expect(view.getByText('dark/dark')).toBeInTheDocument());
  expect(client.getQueryData(queryKeys.config)).toMatchObject({
    theme: 'missing',
  });
});
