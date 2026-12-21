import { I18nProvider } from '../i18n';
import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { Notification } from '@yes-chef/core/api';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useNotifications } from './notifications';
import { NOTIFICATION_MS, NOTIFICATION_TONE, Toasts } from './Toasts';

const asking = {
  kind: 'question',
  workflowName: 'PR',
  node: 'Review',
  task: 'PR 123 · Review',
  taskId: 't1',
  workflow: 'pr-review',
} satisfies Notification;

beforeEach(() => useNotifications.setState({ items: [] }));

describe('Toasts', () => {
  it('returns the title and content of received notification in the notification area', () => {
    render(<Toasts />);

    act(() => useNotifications.getState().push(asking));

    const region = screen.getByRole('region', { name: '알림' });
    expect(region).toHaveTextContent('PR 123 · Review');
    expect(region).toHaveTextContent('“Review” 노드가 답변을 기다립니다.');
  });

  it('translates visible system notifications again and leaves plugin text untouched', () => {
    const { rerender } = render(
      <I18nProvider language="ko">
        <Toasts />
      </I18nProvider>,
    );
    act(() => {
      useNotifications.getState().push({
        ...asking,
        kind: 'error',
        error: {
          code: 'CONDITION_RIGHT_MISSING',
          message: 'The comparison value is missing.',
        },
      });
      useNotifications.getState().push({
        kind: 'node',
        workflow: 'demo',
        title: 'Plugin {title}',
        body: 'Original {node}',
      });
    });
    expect(
      screen.getByText('“Review” 노드가 오류로 멈췄습니다. 비교값이 없습니다.'),
    ).toBeInTheDocument();
    expect(screen.getByText('Original {node}')).toBeInTheDocument();
    rerender(
      <I18nProvider language="en">
        <Toasts />
      </I18nProvider>,
    );
    expect(
      screen.getByText(
        'Node “Review” stopped with an error. The comparison value is missing.',
      ),
    ).toBeInTheDocument();
    expect(screen.getByText('Original {node}')).toBeInTheDocument();
  });

  it('runs to the corresponding task conversation and closes the notification', async () => {
    render(<Toasts />);
    act(() => useNotifications.getState().push(asking));

    await userEvent.click(
      screen.getByRole('button', { name: /PR 123 · Review/ }),
    );

    await waitFor(() =>
      expect(window.location.hash).toBe('#/workflows/pr-review/tasks/t1'),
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
        chat: 'PR review setup',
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
        .push({ kind: 'done', chat: '종료', chatId: 'c-1' }),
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
      useNotifications.getState().push({
        kind: 'node',
        workflow: 'pr',
        title: 'Deployment complete',
        body: '',
      }),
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
        useNotifications.getState().push({ ...asking, task: 'Second' }),
      );

      act(() => vi.advanceTimersByTime(1000));

      expect(screen.queryByText('PR 123 · Review')).not.toBeInTheDocument();
      expect(screen.getByText('[PR] Second')).toBeInTheDocument();
    });
  });
});
