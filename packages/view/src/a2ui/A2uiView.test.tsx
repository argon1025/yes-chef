import type { MessageRequest } from '@yes-chef/core/api';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import A2uiView from './A2uiView';
import { renderMermaid } from './mermaid';
import { stubLayoutApis } from './test-dom';
import {
  ASK_MESSAGES,
  BASIC_CATALOG_ID,
  DIAGRAM_MESSAGES,
  FLOW_MESSAGES,
} from './test-messages';

// jsdom does not support mermaid. Actual diagrams are not verified
vi.mock('./mermaid', () => ({ renderMermaid: vi.fn() }));

beforeEach(() => {
  stubLayoutApis();
  vi.mocked(renderMermaid).mockImplementation(
    async (source) => `<svg><text>${source.trim()}</text></svg>`,
  );
});

describe('A2uiView', () => {
  it('renders a screen with text markdown', async () => {
    render(<A2uiView messages={ASK_MESSAGES} active onAction={vi.fn()} />);

    expect(await screen.findByText('continue')).toContainHTML(
      '<strong>continue</strong>',
    );
    expect(screen.getByRole('button', { name: 'Approve' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Hold' })).toBeInTheDocument();
  });

  it('renders a screen with base components and yes-chef diagram components', async () => {
    const { container } = render(
      <A2uiView messages={DIAGRAM_MESSAGES} active onAction={vi.fn()} />,
    );

    const diagram = await screen.findByRole('img', { name: '다이어그램' });
    expect(diagram).toHaveTextContent('sequenceDiagram');
    expect(container).toHaveTextContent('Order flow');
  });

  it('renders yes-chef flow simulation component', async () => {
    render(<A2uiView messages={FLOW_MESSAGES} active onAction={vi.fn()} />);

    expect(
      await screen.findByRole('group', { name: '흐름 시뮬레이션' }),
    ).toBeInTheDocument();
    expect(screen.getByText('Order saved as PENDING')).toBeInTheDocument();
  });

  it('returns action and button name as conversation request on click', async () => {
    const onAction = vi.fn();
    render(<A2uiView messages={ASK_MESSAGES} active onAction={onAction} />);

    await userEvent.click(await screen.findByRole('button', { name: 'Hold' }));

    await waitFor(() => expect(onAction).toHaveBeenCalledTimes(1));
    const [message] = onAction.mock.calls[0]! as [MessageRequest];
    const { version, action } = JSON.parse(message.text);
    expect(version).toBe('1.0');
    expect(action.timestamp).toEqual(expect.any(String));
    expect(action).toMatchObject({
      name: 'hold',
      surfaceId: 'main',
      sourceComponentId: 'holdBtn',
      context: { step: 'plan' },
    });
    expect(message.display).toBe('Hold · step: plan');
  });

  it('keeps screen from being clickable and does not advance on click', async () => {
    const onAction = vi.fn();
    render(
      <A2uiView messages={ASK_MESSAGES} active={false} onAction={onAction} />,
    );

    const button = await screen.findByRole('button', { name: 'Approve' });
    expect(button.closest('[inert]')).not.toBeNull();
    await userEvent.click(button);

    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(onAction).not.toHaveBeenCalled();
  });

  it('keeps flow simulation available for viewing even on unclickable screen', async () => {
    render(
      <A2uiView messages={FLOW_MESSAGES} active={false} onAction={vi.fn()} />,
    );

    const next = await screen.findByRole('button', { name: '다음' });
    expect(next.closest('[inert]')).toBeNull();
    await userEvent.click(next);

    expect(screen.getByText('2 / 2')).toBeInTheDocument();
  });

  it('returns button to clickable state when re-enabled', async () => {
    const { rerender } = render(
      <A2uiView messages={ASK_MESSAGES} active={false} onAction={vi.fn()} />,
    );
    const button = await screen.findByRole('button', { name: 'Approve' });
    await waitFor(() => expect(button).toHaveAttribute('inert'));

    rerender(<A2uiView messages={ASK_MESSAGES} active onAction={vi.fn()} />);

    expect(button).not.toHaveAttribute('inert');
  });

  it('returns reason for unrendered component', async () => {
    const broken = [
      {
        version: '1.0',
        createSurface: {
          surfaceId: 'x',
          components: [
            {
              id: 'root',
              component: 'Nope',
              '@catalogId': BASIC_CATALOG_ID,
            },
          ],
        },
      },
    ];
    render(<A2uiView messages={broken} active onAction={vi.fn()} />);

    expect(
      await screen.findByText(/^화면을 표시할 수 없습니다: .*Nope/),
    ).toBeInTheDocument();
  });
});
