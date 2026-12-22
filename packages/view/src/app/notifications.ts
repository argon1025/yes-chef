import type { Notification } from '@yes-chef/core/api';
import { create } from 'zustand';
import { parseRoute, taskRoute, type Route } from '../router';
import { REASON_TONE } from '../status';

export const NOTIFICATION_TONE = { ...REASON_TONE, update: 'blue', node: 'blue' };

// Notification text can include private task data. Keep only a bounded history in this window.
export const MAX_HISTORY = 100;
export type InAppNotification = Notification & { id: number; receivedAt: string; read: boolean };

interface NotificationState {
  history: InAppNotification[];
  lastUpdate: string | null;
  push(notification: Notification): void;
  markRead(id?: number): void;
}

export function targetOf(item: Notification): Route {
  if (item.kind === 'update') return { name: 'settings', section: 'version' };
  if (item.chatId !== undefined) return { name: 'chat', id: item.chatId };
  if (!item.taskId) return { name: 'workflow', id: item.workflow };
  return taskRoute({ workflow: item.workflow, id: item.taskId });
}

export const useNotifications = create<NotificationState>((set) => ({
  history: [],
  lastUpdate: null,
  push: (notification) =>
    set((state) => {
      // The initial update query and the live stream may report the same release in either order.
      if (notification.kind === 'update' && state.lastUpdate === notification.version) return state;
      const route = notification.chatId && parseRoute(window.location.hash);
      const read = !!route && route.name === 'chat' && route.id === notification.chatId;
      const id = (state.history[0]?.id ?? 0) + 1;
      const item = { ...notification, id, receivedAt: new Date().toISOString(), read };
      return {
        lastUpdate: notification.kind === 'update' ? notification.version : state.lastUpdate,
        history: [item, ...state.history].slice(0, MAX_HISTORY),
      };
    }),
  markRead: (id) =>
    set((state) => ({
      history: state.history.map((item) => (id === undefined || item.id === id ? { ...item, read: true } : item)),
    })),
}));
