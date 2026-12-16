import { render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DiagramView } from './Diagram';
import { renderMermaid } from './mermaid';

// jsdom does not support mermaid rendering, so it substitutes the rendering location with a fake one. Actual
// diagram rendering is not verified.
vi.mock('./mermaid', () => ({ renderMermaid: vi.fn() }));
const render$ = vi.mocked(renderMermaid);

beforeEach(() => {
  render$.mockReset();
  render$.mockImplementation(
    async (source) => `<svg data-testid="svg"><text>${source}</text></svg>`,
  );
});

describe('DiagramView', () => {
  it('renders Mermaid text as SVG diagram', async () => {
    render(<DiagramView source="graph TD; A-->B" />);

    const figure = await screen.findByRole('img', { name: '다이어그램' });
    expect(figure.querySelector('svg')).toHaveTextContent('graph TD; A-->B');
  });

  it('shows the reason and original text if rendering fails', async () => {
    render$.mockRejectedValue(new Error('Parse error on line 1'));

    render(<DiagramView source="oops" />);

    expect(
      await screen.findByText(
        '다이어그램을 표시할 수 없습니다. (Parse error on line 1)',
      ),
    ).toBeInTheDocument();
    expect(screen.getByText('oops')).toBeInTheDocument();
  });

  it('redraws only when text changes', async () => {
    const { rerender } = render(<DiagramView source="graph TD; A-->B" />);
    await screen.findByRole('img');

    rerender(<DiagramView source="graph TD; A-->B" />);
    expect(render$).toHaveBeenCalledTimes(1);

    rerender(<DiagramView source="graph TD; B-->C" />);
    expect(
      await screen.findByText('graph TD; B-->C', { selector: 'text' }),
    ).toBeInTheDocument();
    expect(render$).toHaveBeenCalledTimes(2);
  });
});
