import type { Notification } from '@yes-chef/core/api';
import { beforeEach, describe, expect, it } from 'vitest';
import { MAX_NOTIFICATIONS, useNotifications } from './notifications';

const asking = (title: string): Notification => ({
  kind: 'node',
  title,
  body: 'Waiting for an answer',
  taskId: 't1',
  workflow: 'pr-review',
});

describe('useNotifications', () => {
  beforeEach(() => useNotifications.setState({ items: [] }));

  it('appends number to each received notification and stacks them in order', () => {
    const { push } = useNotifications.getState();

    push(asking('First'));
    push(asking('Second'));

    const { items } = useNotifications.getState();
    expect(items.map((item) => item.kind === 'node' && item.title)).toEqual([
      'First',
      'Second',
    ]);
    expect(items[0]!.id).not.toBe(items[1]!.id);
    expect(items[0]).toMatchObject(asking('First'));
  });

  it('removes closed notifications', () => {
    const { push, dismiss } = useNotifications.getState();
    push(asking('First'));
    push(asking('Second'));

    dismiss(useNotifications.getState().items[0]!.id);

    expect(
      useNotifications
        .getState()
        .items.map((item) => item.kind === 'node' && item.title),
    ).toEqual(['Second']);
  });

  it('removes older notifications when count exceeds defined limit', () => {
    const { push } = useNotifications.getState();

    for (let index = 0; index <= MAX_NOTIFICATIONS; index++) {
      push(asking(`${index}`));
    }

    const { items } = useNotifications.getState();
    expect(items).toHaveLength(MAX_NOTIFICATIONS);
    expect(items[0]).toMatchObject(asking('1'));
  });

  describe('shows assistant conversation notification', () => {
    const done = (chatId: string): Notification => ({
      kind: 'done',
      chat: 'PR review setup',
      chatId,
    });

    it('does not add when conversation is already open', () => {
      window.location.hash = '#/chats/c-1';

      useNotifications.getState().push(done('c-1'));

      expect(useNotifications.getState().items).toEqual([]);
    });

    it('adds when in different conversation, new conversation, or different screen', () => {
      const { push } = useNotifications.getState();

      window.location.hash = '#/chats/c-2';
      push(done('c-1'));
      window.location.hash = '#/chats';
      push(done('c-1'));
      window.location.hash = '#/';
      push(done('c-1'));

      expect(useNotifications.getState().items).toHaveLength(3);
    });

    it('adds notification for task even when assistant conversation is open', () => {
      window.location.hash = '#/chats/c-1';

      useNotifications.getState().push(asking('작업'));

      expect(useNotifications.getState().items).toHaveLength(1);
    });
  });
});
