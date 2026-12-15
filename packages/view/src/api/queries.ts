import { queryOptions, type QueryKey } from '@tanstack/react-query';
import { byRecentChat, isOlder, mergeEvents, newerRecords } from './cache';
import * as api from './client';
import { queryKeys as keys } from './keys';

export const configQuery = queryOptions({ queryKey: keys.config, queryFn: api.getConfig });

// Combines cache at response arrival time and preserves SSE received during query execution.
function live<T, K extends QueryKey>(
  queryKey: K,
  load: () => Promise<T>,
  merge: (data: T, cached: T | undefined) => T,
) {
  return queryOptions({
    queryKey,
    queryFn: async ({ client }) => merge(await load(), client.getQueryData<T>(queryKey)),
  });
}

export const tasksQuery = (filter: api.TaskFilter = {}) =>
  live(keys.tasks.list(filter), () => api.listTasks(filter), newerRecords);
export const taskQuery = (id: string) =>
  live(
    keys.tasks.detail(id),
    () => api.getTask(id),
    (data, cached) => (cached && isOlder(data.task, cached.task) ? { ...data, task: cached.task } : data),
  );
export const taskEventsQuery = (id: string) => live(keys.tasks.events(id), () => api.getTaskEvents(id), mergeEvents);
export const chatsQuery = () =>
  live(keys.chats.list, api.listChats, (data, cached) => newerRecords(data, cached).toSorted(byRecentChat));
export const chatQuery = (id: string) =>
  live(
    keys.chats.detail(id),
    () => api.getChat(id),
    (data, cached) => (cached && isOlder(data, cached) ? cached : data),
  );
export const chatEventsQuery = (id: string) => live(keys.chats.events(id), () => api.getChatEvents(id), mergeEvents);
