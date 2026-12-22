import { act, screen, within } from '@testing-library/react';
import { createQueryClient } from '../api/query-client';
import { renderWithClient } from '../test/query';
import { stubFetch } from '../test/fetch';
import userEvent from '@testing-library/user-event';
import { beforeEach, expect, it, vi } from 'vitest';
import { I18nProvider } from '../i18n';
import { NotificationCenter } from './NotificationCenter';
import { useNotifications } from './notifications';

beforeEach(() => {
  window.location.hash = '#/';
  useNotifications.setState(useNotifications.getInitialState());
  stubFetch({ 'GET /api/update': { available: false, latest: null } });
});

it('opens a notification, returns focus, and lets the user mark the remaining entries as read', async () => {
  const user = userEvent.setup();
  renderWithClient(<NotificationCenter />, createQueryClient());
  const toggle = screen.getByRole('button', { name: '알림 목록' });
  await user.click(toggle);
  expect(screen.getByText('받은 알림이 없습니다')).toBeVisible();
  await user.keyboard('{Escape}');
  expect(toggle).toHaveFocus();
  act(() => {
    const { push } = useNotifications.getState();
    push({ kind: 'done', chatId: 'c1', chat: 'Assistant' });
    push({
      kind: 'node',
      taskId: 't1',
      workflow: 'wf',
      title: 'Upload',
      body: 'Done',
    });
  });
  expect(toggle).toHaveAccessibleName(/2개/);
  await user.click(toggle);
  const panel = within(screen.getByRole('dialog'));
  expect(panel.getAllByRole('listitem')[0]).toHaveTextContent('Upload');
  await user.click(panel.getByRole('button', { name: /Upload/ }));
  expect(window.location.hash).toBe('#/workflows/wf/tasks/t1');
  expect(toggle).toHaveAccessibleName(/1개/);
  expect(screen.queryByRole('dialog')).toBeNull();
  await user.click(toggle);
  await user.click(screen.getByRole('button', { name: '모두 읽음' }));
  expect(toggle).toHaveAccessibleName('알림 목록');
  expect(screen.getAllByRole('listitem')).toHaveLength(2);
  await user.click(screen.getByRole('button', { name: /Assistant/ }));
  expect(window.location.hash).toBe('#/chats/c1');
});

it('replaces the inline preview and keeps both notifications when it expires', () => {
  vi.useFakeTimers();
  try {
    renderWithClient(<NotificationCenter />, createQueryClient());
    const { push } = useNotifications.getState();
    act(() => push({ kind: 'done', chatId: 'c-1', chat: 'First' }));
    act(() => vi.advanceTimersByTime(7000));
    act(() =>
      push({ kind: 'node', workflow: 'demo', title: 'Latest', body: 'Done' }),
    );
    act(() => vi.advanceTimersByTime(1000));
    expect(screen.queryByText('First')).toBeNull();
    expect(screen.getByText('Latest')).toBeVisible();
    act(() => vi.advanceTimersByTime(7000));
    expect(screen.queryByText('Latest')).toBeNull();
    expect(
      screen.getByRole('button', { name: /읽지 않은 알림 2개/ }),
    ).toBeVisible();
    expect(useNotifications.getState().history).toHaveLength(2);
  } finally {
    vi.useRealTimers();
  }
});

it('retranslates system notices, preserves plugin text and links a source notice to its workflow', async () => {
  const view = (language: 'en' | 'ko') => (
    <I18nProvider language={language}>
      <NotificationCenter />
    </I18nProvider>
  );
  const { rerender } = renderWithClient(view('ko'), createQueryClient());
  const { push } = useNotifications.getState();
  act(() => {
    push({
      kind: 'error',
      workflowName: 'PR',
      node: 'Review',
      task: 'PR 123',
      taskId: 't1',
      workflow: 'demo',
      error: {
        code: 'CONDITION_RIGHT_MISSING',
        message: 'The comparison value is missing.',
      },
    });
    push({
      kind: 'node',
      workflow: 'demo',
      title: 'Plugin {title}',
      body: 'Original {node}',
    });
  });
  await userEvent.click(screen.getByRole('button', { name: /알림 목록/ }));
  const panel = within(screen.getByRole('dialog'));
  expect(
    panel.getByText('“Review” 노드가 오류로 멈췄습니다. 비교값이 없습니다.'),
  ).toBeVisible();
  rerender(view('en'));
  expect(
    panel.getByText(
      'Node “Review” stopped with an error. The comparison value is missing.',
    ),
  ).toBeVisible();
  expect(panel.getByText('Original {node}')).toBeVisible();
  await userEvent.click(panel.getByRole('button', { name: /Plugin/ }));
  expect(window.location.hash).toBe('#/workflows/demo');
});
