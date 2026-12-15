import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { Notification } from '@yes-chef/core/api';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useNotifications } from './notifications';
import { NOTIFICATION_MS, NOTIFICATION_TONE, Toasts } from './Toasts';

const asking: Notification = {
  kind: 'question',
  title: 'PR 123 · Review',
  body: '에이전트가 질문했습니다',
  taskId: 't1',
  workflow: 'pr-review',
};

beforeEach(() => useNotifications.setState({ items: [] }));

describe('Toasts', () => {
  it('returns the title and content of received notification in the notification area', () => {
    render(<Toasts />);

    act(() => useNotifications.getState().push(asking));

    const region = screen.getByRole('region', { name: '알림' });
    expect(region).toHaveTextContent('PR 123 · Review');
    expect(region).toHaveTextContent('에이전트가 질문했습니다');
  });

  it('runs to the corresponding task conversation and closes the notification', async () => {
    render(<Toasts />);
    act(() => useNotifications.getState().push(asking));

    await userEvent.click(
      screen.getByRole('button', { name: /PR 123 · Review/ }),
    );

    await waitFor(() =>
      expect(window.location.hash).toBe('#/workflows/pr-review?task=t1'),
    );
    expect(useNotifications.getState().items).toEqual([]);
  });

  it('keeps the notification closed by clicking the close button', async () => {
    render(<Toasts />);
    act(() => useNotifications.getState().push(asking));

    await userEvent.click(screen.getByRole('button', { name: '알림 닫기' }));

    expect(screen.queryByText('PR 123 · Review')).not.toBeInTheDocument();
  });

  it('navigates to the assistant conversation when the assistant notification is tapped', async () => {
    render(<Toasts />);
    act(() =>
      useNotifications.getState().push({
        kind: 'done',
        title: 'PR review setup',
        body: '응답을 마쳤습니다',
        chatId: 'c-1',
      }),
    );

    await userEvent.click(
      screen.getByRole('button', { name: /PR review setup/ }),
    );

    await waitFor(() => expect(window.location.hash).toBe('#/chats/c-1'));
    expect(useNotifications.getState().items).toEqual([]);
  });

  it("displays green for completed notifications and matches the task's color for others", () => {
    render(<Toasts />);
    act(() =>
      useNotifications
        .getState()
        .push({ kind: 'done', title: '종료', body: '', chatId: 'c-1' }),
    );

    expect(screen.getByText('종료').closest('.w-toast')).toHaveAttribute(
      'data-tone',
      'green',
    );
    expect(NOTIFICATION_TONE).toEqual({
      question: 'amber',
      approval: 'amber',
      review: 'amber',
      error: 'red',
      undeclared: 'red',
      node: 'blue',
      done: 'green',
    });
  });

  it('prevents interaction when no task is assigned to the notification', () => {
    render(<Toasts />);

    act(() =>
      useNotifications
        .getState()
        .push({ kind: 'node', title: 'Deployment complete', body: '' }),
    );

    expect(screen.getByText('Deployment complete')).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: /Deployment complete/ }),
    ).not.toBeInTheDocument();
  });

  describe('after a period of time', () => {
    beforeEach(() => vi.useFakeTimers());
    afterEach(() => vi.useRealTimers());

    it('closes itself after the specified time for each notification', () => {
      render(<Toasts />);
      act(() => useNotifications.getState().push(asking));
      act(() => vi.advanceTimersByTime(NOTIFICATION_MS - 1000));
      act(() =>
        useNotifications.getState().push({ ...asking, title: 'Second' }),
      );

      act(() => vi.advanceTimersByTime(1000));

      expect(screen.queryByText('PR 123 · Review')).not.toBeInTheDocument();
      expect(screen.getByText('Second')).toBeInTheDocument();
    });
  });
});
