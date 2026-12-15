import type { TextPart } from '@yes-chef/core/api';
import { render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { TimelineRows } from './Timeline';
import type { Row } from './rows';

const load = vi.hoisted(() => vi.fn());
vi.mock('../a2ui/A2uiView', () => {
  load();
  throw new Error('A2UI load failed');
});

function timeline(parts: TextPart[]) {
  const row: Row = {
    key: 1,
    type: 'text',
    live: true,
    event: { kind: 'text', seq: 1, at: '2026-12-11T00:00:00Z', parts },
  };
  return <TimelineRows rows={[row]} render={() => null} />;
}

it('loads A2UI piece only when available and maintains conversation before and after load failure', async () => {
  const before: TextPart = { type: 'text', text: 'Request confirmed.' };
  const { rerender } = render(timeline([before]), { onCaughtError: () => {} });
  expect(screen.getByText(before.text)).toBeInTheDocument();
  expect(load).not.toHaveBeenCalled();
  rerender(
    timeline([
      before,
      { type: 'a2ui', surfaceId: 'main', messages: [], hasAction: true },
      { type: 'text', text: 'You can wait.' },
    ]),
  );
  expect(await screen.findByRole('alert')).toHaveTextContent(
    '화면을 표시할 수 없습니다',
  );
  expect(load).toHaveBeenCalledTimes(1);
  expect(screen.getByText(before.text)).toBeInTheDocument();
  expect(screen.getByText('You can wait.')).toBeInTheDocument();
});
