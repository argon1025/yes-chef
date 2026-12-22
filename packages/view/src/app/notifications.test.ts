import type { Notification } from '@yes-chef/core/api';
import { beforeEach, expect, it } from 'vitest';
import { MAX_HISTORY, useNotifications } from './notifications';

const asking = (title: string): Notification => ({
  kind: 'node',
  title,
  body: 'Waiting for an answer',
  taskId: 't1',
  workflow: 'pr-review',
});

beforeEach(() => {
  window.location.hash = '#/';
  useNotifications.setState(useNotifications.getInitialState());
});

it('keeps the newest 100 entries, including repeated workflow messages, in arrival order', () => {
  const { push } = useNotifications.getState();
  push(asking('Oldest'));
  for (let i = 0; i < MAX_HISTORY - 1; i++) push(asking('Same task'));
  push(asking('Latest'));
  const { history } = useNotifications.getState();
  expect(history).toHaveLength(MAX_HISTORY);
  expect(history[0]).toMatchObject({ ...asking('Latest'), read: false });
  expect(history.at(-1)).toMatchObject(asking('Same task'));
  expect(new Set(history.map((item) => item.id)).size).toBe(MAX_HISTORY);
});

it('keeps read notifications and marks later messages as unread', () => {
  const { push, markRead } = useNotifications.getState();
  push(asking('First'));
  push(asking('Second'));
  markRead(useNotifications.getState().history[1]!.id);
  expect(useNotifications.getState().history.map((item) => item.read)).toEqual([
    false,
    true,
  ]);
  markRead();
  push(asking('Third'));
  expect(useNotifications.getState().history.map((item) => item.read)).toEqual([
    false,
    true,
    true,
  ]);
});

it('remembers the last announced update even after it leaves the history', () => {
  const { push } = useNotifications.getState();
  push({ kind: 'update', version: '2.0.0' });
  for (let i = 0; i < MAX_HISTORY; i++) push(asking('Activity'));
  push({ kind: 'update', version: '2.0.0' });
  expect(useNotifications.getState().history[0]?.kind).toBe('node');
  push({ kind: 'update', version: '2.1.0' });
  expect(useNotifications.getState().history[0]).toMatchObject({
    kind: 'update',
    version: '2.1.0',
  });
});

it('keeps replies to the open chat as read without muting other tasks or chats', () => {
  window.location.hash = '#/chats/c-1';
  const { push } = useNotifications.getState();
  push({ kind: 'done', chatId: 'c-1', chat: 'Current' });
  push({ kind: 'done', chatId: 'c-2', chat: 'Other' });
  push(asking('Task'));
  expect(useNotifications.getState().history.map((item) => item.read)).toEqual([
    false,
    false,
    true,
  ]);
});
