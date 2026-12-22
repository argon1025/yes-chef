import type { Notification } from '@yes-chef/core';

export function notificationRoute(
  notification: Partial<Pick<Notification, 'kind' | 'workflow' | 'taskId' | 'chatId'>>,
): string | null {
  if (notification.kind === 'update') return '#/settings?section=version';
  const { workflow, taskId, chatId } = notification;
  if (chatId) return chatRoute(chatId);
  if (!workflow) return null;
  const base = `#/workflows/${encodeURIComponent(workflow)}`;
  return taskId ? `${base}/tasks/${encodeURIComponent(taskId)}` : base;
}

function chatRoute(chatId: string): string {
  return `#/chats/${encodeURIComponent(chatId)}`;
}

export interface WindowState {
  focused: boolean;
  url: string;
}

export function watchingChat(chatId: string | undefined, window: WindowState | null): boolean {
  return Boolean(chatId && window?.focused && URL.parse(window.url)?.hash.split('?')[0] === chatRoute(chatId));
}

type Navigation = { kind: 'hash'; script: string } | { kind: 'load'; url: string };

export function navigationTo(hash: string, currentUrl: string, appUrl: string): Navigation {
  const { origin } = new URL(appUrl);
  // If a window is already open with the same origin, only update the hash to prevent loss of currently entered
  // content.
  return URL.parse(currentUrl)?.origin === origin
    ? { kind: 'hash', script: `location.hash = ${JSON.stringify(hash)}` }
    : { kind: 'load', url: `${origin}/${hash}` };
}
