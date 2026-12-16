import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { ApiRequestError } from '../api/client';
import { EmptyState, ErrorState, Spinner } from './states';

describe('Spinner', () => {
  it('shows loading status', () => {
    render(<Spinner />);

    expect(
      screen.getByRole('status', { name: '불러오는 중' }),
    ).toBeInTheDocument();
  });

  it('accepts a name to indicate what is being awaited', () => {
    render(<Spinner label="목록을 가져오는 중" />);

    expect(
      screen.getByRole('status', { name: '목록을 가져오는 중' }),
    ).toBeInTheDocument();
  });
});

describe('EmptyState', () => {
  it('displays title, description, and tasks', () => {
    render(
      <EmptyState
        title="워크플로가 없습니다"
        description="새 워크플로를 만들어 보세요"
        action={<button type="button">새 워크플로</button>}
      />,
    );

    expect(
      screen.getByRole('heading', { name: '워크플로가 없습니다' }),
    ).toBeInTheDocument();
    expect(screen.getByText('새 워크플로를 만들어 보세요')).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: '새 워크플로' }),
    ).toBeInTheDocument();
  });
});

describe('ErrorState', () => {
  it('shows reason for failed request', () => {
    const error = new ApiRequestError({
      code: 'NOT_FOUND',
      reason: 'WORKFLOW_NOT_FOUND',
      message: 'Workflow not found: pr-review',
      params: { workflow: 'pr-review' },
      status: 404,
    });

    render(<ErrorState error={error} />);

    const alert = screen.getByRole('alert');
    expect(alert).toHaveTextContent('오류가 발생했습니다');
    expect(alert).toHaveTextContent('워크플로를 찾을 수 없습니다. pr-review');
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });

  it('shows retry button if retry is available', async () => {
    const onRetry = vi.fn();
    render(
      <ErrorState
        error={new Error('x')}
        title="목록을 읽지 못했습니다"
        onRetry={onRetry}
      />,
    );

    expect(screen.getByRole('alert')).toHaveTextContent(
      '목록을 읽지 못했습니다',
    );
    await userEvent.click(screen.getByRole('button', { name: '다시 시도' }));

    expect(onRetry).toHaveBeenCalledTimes(1);
  });
});
