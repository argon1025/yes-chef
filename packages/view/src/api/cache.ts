import type { ChatRecord, TaskLast, TaskRecord } from '@yes-chef/core/api';
import type { TaskFilter } from './client';

interface Sequenced {
  seq: number;
}

interface Updated {
  updatedAt: string;
}

export function mergeEvents<E extends Sequenced>(base: E[], extra: readonly E[] = []): E[] {
  const ordered = base.every((event, i) => !i || base[i - 1]!.seq < event.seq);
  // The initial fetch and arriving SSEs in order do not reindex the full record set
  if (ordered && !extra.length) return base;
  if (ordered && extra.length === 1 && (!base.length || base.at(-1)!.seq < extra[0]!.seq)) return base.concat(extra);

  const bySeq = new Map(base.map((event) => [event.seq, event]));
  for (const event of extra) if (!bySeq.has(event.seq)) bySeq.set(event.seq, event);
  return ordered && bySeq.size === base.length ? base : [...bySeq.values()].sort((a, b) => a.seq - b.seq);
}

export function hasGap(events: readonly Sequenced[]): boolean {
  return events.some((event, index) => index > 0 && event.seq !== events[index - 1]!.seq + 1);
}

export function matchesFilter(task: TaskRecord, filter: TaskFilter): boolean {
  return (
    (filter.workflow === undefined || task.workflow === filter.workflow) &&
    (filter.status === undefined || task.status === filter.status)
  );
}

export function isOlder(record: Updated, than: Updated): boolean {
  return Date.parse(record.updatedAt) < Date.parse(than.updatedAt);
}

export function upsertTask(list: TaskRecord[], task: TaskRecord, filter: TaskFilter, stale = isOlder): TaskRecord[] {
  const index = list.findIndex((item) => item.id === task.id);
  const existing = list[index];
  if (existing && stale(task, existing)) return list;
  if (!matchesFilter(task, filter)) {
    return existing ? list.filter((item) => item.id !== task.id) : list;
  }
  if (!existing) return [...list, task];
  return list.with(index, task);
}

export function withoutWorkflow(list: TaskRecord[], workflow: string): TaskRecord[] {
  const next = list.filter((task) => task.workflow !== workflow);
  return next.length === list.length ? list : next;
}

export function withLast(task: TaskRecord, last: TaskLast): TaskRecord {
  const known = task.last;
  if (
    known &&
    ((known.kind === last.kind && known.text === last.text && known.at === last.at) ||
      Date.parse(known.at) > Date.parse(last.at))
  ) {
    return task;
  }
  return { ...task, last };
}

export function updateLast(list: TaskRecord[], taskId: string, last: TaskLast): TaskRecord[] {
  const index = list.findIndex((item) => item.id === taskId);
  if (index === -1) return list;
  const task = list[index]!;
  const next = withLast(task, last);
  if (next === task) return list;
  return list.with(index, next);
}

export function newerRecords<T extends Updated & { id: string }>(fetched: T[], cached: readonly T[] | undefined): T[] {
  if (!cached) return fetched;
  const byId = new Map(cached.map((item) => [item.id, item]));
  return fetched.map((item) => {
    const known = byId.get(item.id);
    return known && isOlder(item, known) ? known : item;
  });
}

export function byRecentChat(a: ChatRecord, b: ChatRecord): number {
  if (a.updatedAt !== b.updatedAt) return a.updatedAt > b.updatedAt ? -1 : 1;
  if (a.createdAt !== b.createdAt) return a.createdAt > b.createdAt ? -1 : 1;
  if (a.id === b.id) return 0;
  return a.id > b.id ? -1 : 1;
}

export function upsertChat(list: ChatRecord[], chat: ChatRecord): ChatRecord[] {
  const existing = list.find((item) => item.id === chat.id);
  if (existing && isOlder(chat, existing)) return list;
  return [...list.filter((item) => item.id !== chat.id), chat].sort(byRecentChat);
}

export function withoutChat(list: ChatRecord[], id: string): ChatRecord[] {
  const next = list.filter((item) => item.id !== id);
  return next.length === list.length ? list : next;
}
