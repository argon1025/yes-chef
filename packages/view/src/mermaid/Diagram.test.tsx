import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DiagramView } from './DiagramView';
import { renderMermaid } from './render';

// jsdom lacks SVG measurement. WorkflowDiagram.test.tsx covers the real parser and workflow cards.
vi.mock('./render', () => ({ renderMermaid: vi.fn() }));
const render$ = vi.mocked(renderMermaid);

beforeEach(() => {
  render$.mockReset();
  render$.mockImplementation(
    async (source) => `<svg data-testid="svg"><text>${source}</text></svg>`,
  );
});

describe('DiagramView', () => {
  it('centers the loading indicator in the diagram body until the SVG is ready', async () => {
    render(<DiagramView source="graph TD; A-->B" />);

    const loading = screen.getByRole('status', { name: '다이어그램 생성 중' });
    expect(loading).toHaveClass('w-full', 'items-center', 'justify-center');
    const figure = await screen.findByRole('img', { name: '다이어그램' });
    expect(loading).not.toBeInTheDocument();
    expect(figure.querySelector('svg')).toHaveTextContent('graph TD; A-->B');
  });

  it('switches diagrams independently and keeps the same source on the clipboard in both views', async () => {
    const user = userEvent.setup();
    const source = 'flowchart TD\n  D[Draft] --> R[Review]';
    render(
      <>
        <DiagramView source={source} />
        <DiagramView source="graph LR; X-->Y" />
      </>,
    );
    expect(await screen.findAllByRole('img')).toHaveLength(2);
    await user.click(screen.getAllByRole('button', { name: '코드 복사' })[0]!);
    expect(await navigator.clipboard.readText()).toBe(source);
    await user.click(screen.getAllByRole('button', { name: '원문 보기' })[0]!);
    expect(screen.getByRole('img')).toHaveTextContent('X-->Y');
    expect(
      screen.getByText(/D\[Draft\]/, { selector: 'pre' }).textContent,
    ).toBe(source);
    await navigator.clipboard.writeText('');
    await user.click(screen.getAllByRole('button', { name: '코드 복사' })[0]!);
    expect(await navigator.clipboard.readText()).toBe(source);
    await user.click(screen.getByRole('button', { name: '다이어그램 보기' }));
    expect(screen.getAllByRole('img')).toHaveLength(2);
    expect(screen.queryByText(/D\[Draft\]/, { selector: 'pre' })).toBeNull();
    expect(render$).toHaveBeenCalledTimes(2);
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
    expect(screen.queryByRole('button', { name: '원문 보기' })).toBeNull();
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
