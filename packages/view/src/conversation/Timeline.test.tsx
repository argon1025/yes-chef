import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import { renderMermaid } from '../mermaid/render';
import { TimelineRows } from './Timeline';
import type { Row } from './rows';

vi.mock('../mermaid/render', () => ({ renderMermaid: vi.fn() }));
function timeline(text: string) {
  const row: Row = {
    key: 1,
    type: 'text',
    question: false,
    event: { kind: 'text', seq: 1, at: '2026-12-11T00:00:00Z', text },
  };
  return <TimelineRows rows={[row]} render={() => null} />;
}

it('shows an agent icon and renders a fenced flowchart with the original Mermaid source available for copying', async () => {
  const user = userEvent.setup();
  const source = 'flowchart TD\n  draft["Draft"] --> review{"Review"}';
  const text = 'Approval\n\n```mermaid\n' + source + '\n```';
  vi.mocked(renderMermaid).mockResolvedValueOnce(
    '<svg><text>Review</text></svg>',
  );
  const { container } = render(timeline(text));
  expect(container.querySelector('.td-mark .lucide-bot')).toBeInTheDocument();
  expect(
    await screen.findByRole('img', { name: '다이어그램' }),
  ).toHaveTextContent('Review');
  expect(renderMermaid).toHaveBeenCalledWith(source, expect.any(String));
  await user.click(screen.getByRole('button', { name: '코드 복사' }));
  expect(await navigator.clipboard.readText()).toEqual(source);
  await user.click(screen.getByRole('button', { name: '답변 복사' }));
  expect(await navigator.clipboard.readText()).toEqual(text);
});

it('keeps invalid diagrams readable and leaves other code fences alone', async () => {
  vi.mocked(renderMermaid).mockRejectedValueOnce(new Error('Invalid chart'));
  render(timeline('```mermaid\noops\n```\n\n```text\nplain\n```'));
  expect(
    await screen.findByText('oops', { selector: 'pre' }),
  ).toBeInTheDocument();
  expect(screen.getByText('plain', { selector: 'code' })).toBeInTheDocument();
  expect(screen.getAllByRole('button', { name: '코드 복사' })).toHaveLength(2);
});
