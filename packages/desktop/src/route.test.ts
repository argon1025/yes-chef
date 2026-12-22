import { describe, expect, it } from 'vitest';
// Directly verifies that the screen's address reading matches the expected format. The desktop follows the
// screen's address format when displaying in a window.
import { parseRoute } from '../../view/src/router/routes.js';
import { navigationTo, notificationRoute, watchingChat } from './route.js';

describe('notificationRoute', () => {
  it('opens the version section from an update notification', () => {
    expect(parseRoute(notificationRoute({ kind: 'update' })!)).toEqual({
      name: 'settings',
      section: 'version',
    });
  });

  it('returns workflow and task detail address when both workflow and task exist', () => {
    expect(notificationRoute({ workflow: 'pr-review', taskId: 't1' })).toBe(
      '#/workflows/pr-review/tasks/t1',
    );
  });

  it('returns workflow detail address when only workflow exists', () => {
    expect(notificationRoute({ workflow: 'pr-review' })).toBe(
      '#/workflows/pr-review',
    );
  });

  it('returns no destination if the workflow is missing', () => {
    expect(notificationRoute({ taskId: 't1' })).toBeNull();
    expect(notificationRoute({})).toBeNull();
  });

  it('encodes special characters in ID to read the same workflow and task on screen', () => {
    const hash = notificationRoute({ workflow: 'a b/c?', taskId: 'x&y=#1' })!;
    expect(parseRoute(hash)).toEqual({
      name: 'task',
      list: 'tasks',
      id: 'a b/c?',
      task: 'x&y=#1',
    });
  });
});

describe('sets notificationRoute: assistant conversation', () => {
  it('returns conversation address when assistant conversation has notification', () => {
    expect(notificationRoute({ chatId: 'chat_1' })).toBe('#/chats/chat_1');
    expect(notificationRoute({ chatId: 'a b/c', workflow: 'w' })).toBe(
      '#/chats/a%20b%2Fc',
    );
  });
});

describe('watchingChat', () => {
  const app = 'http://127.0.0.1:4720';
  const at = (hash: string, focused = true) => ({
    focused,
    url: `${app}/${hash}`,
  });

  it('does not notify when the focused window already opened the conversation', () => {
    expect(watchingChat('chat_1', at('#/chats/chat_1'))).toBe(true);
    expect(watchingChat('chat_1', at('#/chats/chat_1?x=1'))).toBe(true);
    expect(watchingChat('a b', at('#/chats/a%20b'))).toBe(true);
  });

  it('notifies when window is not focused, on different screen, or window does not exist', () => {
    expect(watchingChat('chat_1', at('#/chats/chat_1', false))).toBe(false);
    expect(watchingChat('chat_1', at('#/chats/chat_2'))).toBe(false);
    expect(watchingChat('chat_1', at('#/chats/chat_10'))).toBe(false);
    expect(watchingChat('chat_1', at('#/chats'))).toBe(false);
    expect(watchingChat('chat_1', at('#/workflows/w'))).toBe(false);
    expect(watchingChat('chat_1', null)).toBe(false);
    expect(watchingChat('chat_1', { focused: true, url: '' })).toBe(false);
  });

  it('keeps task notification from being filtered', () => {
    expect(watchingChat(undefined, at('#/chats/chat_1'))).toBe(false);
  });
});

describe('navigationTo', () => {
  const app = 'http://127.0.0.1:4720';

  it('keeps app screen open and only updates hash without reloading', () => {
    expect(
      navigationTo('#/workflows/w/tasks/t', `${app}/#/settings`, app),
    ).toEqual({
      kind: 'hash',
      script: 'location.hash = "#/workflows/w/tasks/t"',
    });
  });

  it('returns app URL with hash when no content is open or different address', () => {
    expect(navigationTo('#/workflows/w', '', app)).toEqual({
      kind: 'load',
      url: `${app}/#/workflows/w`,
    });
    expect(
      navigationTo('#/workflows/w', 'chrome-error://chromewebdata/', app),
    ).toEqual({ kind: 'load', url: `${app}/#/workflows/w` });
  });

  it('keeps script boundaries even when hash contains quotes', () => {
    const navigation = navigationTo(`#/workflows/a'"b`, `${app}/`, app);
    expect(navigation).toEqual({
      kind: 'hash',
      script: `location.hash = ${JSON.stringify(`#/workflows/a'"b`)}`,
    });
  });
});
