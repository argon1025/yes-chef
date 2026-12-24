import type { QueryClient, QueryKey } from '@tanstack/react-query';
import type { ChatRecord, CronStatus, StreamEvent, TaskDetail, TaskRecord } from '@yes-chef/core/api';
import * as cache from './cache';
import type { TaskFilter } from './client';
import { queryKeys as keys } from './keys';

// During initial fetch, it only invalidates and reuses the same request. Before changes, the response is discarded
// and the key currently being subscribed to is re-read from the current screen.
function refresh(client: QueryClient, queryKey: QueryKey, active = true) {
  void client.cancelQueries({ queryKey, fetchStatus: 'fetching' });
  void client.invalidateQueries({ queryKey, refetchType: active ? 'active' : 'none' });
}

export function invalidate(client: QueryClient, ...queries: QueryKey[]) {
  for (const queryKey of queries) refresh(client, queryKey);
}

// If the server sends the full value, it cancels any ongoing fetches for the same key.
export function replaceSnapshot<T>(client: QueryClient, queryKey: QueryKey, value: T) {
  void client.cancelQueries({ queryKey, exact: true });
  client.setQueryData(queryKey, value);
}

// Unopened caches are not created. Changes received before the HTTP response are reflected in the same order, even
// after an ongoing request has updated the cache. Per-key requests are managed by React Query.
export function updateLoaded<T>(
  client: QueryClient,
  queryKey: QueryKey,
  edit: (data: T) => T,
  needsRefresh?: (data: T) => boolean,
) {
  const query = client.getQueryCache().find<T>({ queryKey, exact: true });
  if (!query) return;
  const apply = () => {
    const data = query.state.data;
    if (data === undefined) return;
    const next = edit(data);
    if (next === data) return;
    client.setQueryData(queryKey, next);
    if (needsRefresh?.(next)) invalidate(client, queryKey);
  };
  void query.promise?.then(apply, () => {});
  apply();
}

export function applyCron(client: QueryClient, workflow: string, status: CronStatus) {
  updateLoaded<CronStatus[]>(client, keys.cron(workflow), (list) =>
    list.map((item) => (item.trigger === status.trigger ? status : item)),
  );
}

function taskLists(client: QueryClient, edit: (list: TaskRecord[], filter: TaskFilter) => TaskRecord[]) {
  for (const [key] of client.getQueriesData({ queryKey: keys.tasks.lists })) {
    updateLoaded<TaskRecord[]>(client, key, (list) => edit(list, (key[2] ?? {}) as TaskFilter));
  }
}
function taskDetail(client: QueryClient, id: string, edit: (task: TaskRecord) => TaskRecord) {
  updateLoaded<TaskDetail>(client, keys.tasks.detail(id), (old) => {
    const task = edit(old.task);
    return task === old.task ? old : { ...old, task };
  });
}

function taskWriter(stale: typeof cache.isOlder) {
  return (client: QueryClient, task: TaskRecord) => {
    taskLists(client, (list, filter) => cache.upsertTask(list, task, filter, stale));
    taskDetail(client, task.id, (old) => (stale(task, old) ? old : task));
    invalidate(client, keys.workflows.list);
  };
}

// Only the creation snapshot loses a tie. Stream events can advance multiple nodes in a millisecond.
export const applyCreatedTask = taskWriter((task, old) => Date.parse(task.updatedAt) <= Date.parse(old.updatedAt));
export const applyTask = taskWriter(cache.isOlder);

export function removeTasks(client: QueryClient, taskIds: readonly string[]) {
  const removed = new Set(taskIds);
  taskLists(client, (list) =>
    list.some((task) => removed.has(task.id)) ? list.filter((task) => !removed.has(task.id)) : list,
  );
  // Scan loaded task details and events once, even when a whole history is selected.
  client.removeQueries({
    queryKey: keys.tasks.all,
    predicate: ({ queryKey: [, , id] }) => typeof id === 'string' && removed.has(id),
  });
  invalidate(client, keys.workflows.list);
}

export function removeWorkflowTasks(client: QueryClient, workflow: string) {
  taskLists(client, (list) => cache.withoutWorkflow(list, workflow));
}

export function applyChat(client: QueryClient, chat: ChatRecord) {
  updateLoaded<ChatRecord[]>(client, keys.chats.list, (old) => cache.upsertChat(old, chat));
  updateLoaded<ChatRecord>(client, keys.chats.detail(chat.id), (old) => (cache.isOlder(chat, old) ? old : chat));
}

export function removeChat(client: QueryClient, id: string, refetch: boolean) {
  updateLoaded<ChatRecord[]>(client, keys.chats.list, (old) => cache.withoutChat(old, id));
  refresh(client, keys.chats.detail(id), refetch);
  refresh(client, keys.chats.events(id), false);
}

function addEvent<E extends { seq: number }>(client: QueryClient, key: QueryKey, event: E) {
  updateLoaded<E[]>(client, key, (old) => cache.mergeEvents(old, [event]), cache.hasGap);
}

export function applyStreamEvent(client: QueryClient, event: StreamEvent) {
  switch (event.type) {
    case 'tasks-deleted':
      return removeTasks(client, event.taskIds);
    case 'task':
      return applyTask(client, event.task);
    case 'task-event': {
      const { taskId, event: row, last } = event;
      const detail = keys.tasks.detail(taskId);
      if (last) {
        taskLists(client, (list) => cache.updateLast(list, taskId, last));
        taskDetail(client, taskId, (task) => cache.withLast(task, last));
      }
      if (row.kind === 'node-end') invalidate(client, detail);
      return addEvent(client, keys.tasks.events(taskId), row);
    }
    case 'chat':
      return applyChat(client, event.chat);
    case 'chat-event':
      return addEvent(client, keys.chats.events(event.chatId), event.event);
    case 'chat-deleted':
      return removeChat(client, event.chatId, true);
    // When a workflow is deleted, no delete events are sent per task.
    case 'workflows':
      return invalidate(client, keys.workflows.all, keys.tasks.lists, keys.tasks.details);
    case 'plugins':
      return invalidate(client, keys.plugins, keys.workflows.all, keys.profiles);
    case 'markets':
      return invalidate(client, keys.markets);
    case 'profiles':
      return invalidate(client, keys.profiles, keys.workflows.all);
    case 'cron':
      return applyCron(client, event.workflow, event.status);
    case 'list':
      return replaceSnapshot(client, keys.list(event.workflow, event.trigger), event.list);
    case 'config':
      return replaceSnapshot(client, keys.config, event.config);
    case 'notification':
      if (event.notification.kind === 'update') invalidate(client, keys.update);
      return event.notification;
  }
}
