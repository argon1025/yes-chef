import type { Notification } from '@yes-chef/core/api';
import { create } from 'zustand';
import { parseRoute } from '../router';

/** An in-app notification: the engine's notification with a local ID. */
export interface InAppNotification extends Notification {
  id: number;
}

/**
 * Total number of notifications currently being held. Since OS notifications are also included, older ones are
 * discarded.
 */
export const MAX_NOTIFICATIONS = 5;

interface NotificationState {
  /** Starting from the oldest */
  items: InAppNotification[];
  push(notification: Notification): void;
  dismiss(id: number): void;
}

let lastId = 0;

/**
 * Whether the user already has the notification's assistant conversation open. Such a notification is not shown. Task
 * notifications always are.
 */
function isOnScreen(notification: Notification): boolean {
  if (notification.chatId === undefined) return false;
  const route = parseRoute(window.location.hash);
  return route.name === 'chat' && route.id === notification.chatId;
}

export const useNotifications = create<NotificationState>((set) => ({
  items: [],
  push: (notification) => {
    if (isOnScreen(notification)) return;
    set((state) => ({ items: [...state.items, { ...notification, id: ++lastId }].slice(-MAX_NOTIFICATIONS) }));
  },
  dismiss: (id) => set((state) => ({ items: state.items.filter((item) => item.id !== id) })),
}));
