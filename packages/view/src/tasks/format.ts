import type { TaskLast, TaskRecord } from '@yes-chef/core/api';
import type { Language, Translate } from '../i18n';

const SECOND = 1000;

export function taskTriggerText(trigger: TaskRecord['trigger'], t: Translate) {
  const { on, selection } = trigger;
  const kind = on === 'manual' && selection ? 'list' : on;
  const label = t(`triggerType.${kind}`);
  return selection?.mode === 'batch' ? t('tasks.batch', { label, count: selection.ids.length }) : label;
}

export function formatDateTime(iso: string, language: Language, timeZone?: string): string {
  return new Intl.DateTimeFormat(language, { dateStyle: 'medium', timeStyle: 'short', timeZone }).format(new Date(iso));
}

/** Fixed-width local date and 24-hour time for the narrow workflow history panel. */
export function formatHistoryTime(iso: string): string {
  const date = new Date(iso);
  const two = (value: number) => String(value).padStart(2, '0');
  const day = [date.getFullYear() % 100, date.getMonth() + 1, date.getDate()].map(two).join('.');
  return `${day} ${two(date.getHours())}:${two(date.getMinutes())}`;
}

export function formatTokens(count: number): string {
  return count < 1_000 ? String(count) : `${Math.round(count / 100) / 10}k`;
}

/**
 * Duration formatting: only show major units, omit smaller units that are zero: `45 seconds`, `12 minutes`, `1
 * hour 5 minutes`, `2 days 3 hours`. Negative values (clocks out of sync) are treated as zero seconds
 */
export function formatDuration(ms: number, t: Translate): string {
  const seconds = Math.max(0, Math.floor(ms / SECOND));
  if (seconds < 60) return t('tasks.duration.s', { s: seconds });
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return t('tasks.duration.m', { m: minutes });
  const hours = Math.floor(minutes / 60);
  if (hours < 24) {
    const m = minutes % 60;
    return m > 0 ? t('tasks.duration.hm', { h: hours, m }) : t('tasks.duration.h', { h: hours });
  }
  const days = Math.floor(hours / 24);
  const h = hours % 24;
  return h > 0 ? t('tasks.duration.dh', { d: days, h }) : t('tasks.duration.d', { d: days });
}

export function progressOf(task: Pick<TaskRecord, 'progress' | 'current'>) {
  const { progress } = task;
  if (!progress || progress.total <= 0) return null;
  const total = progress.total;
  const done = Math.min(Math.max(progress.done, 0), total);
  const position = task.current?.done ? done : Math.min(done + 1, total);
  return { position, total };
}

export function lastText(last: TaskLast, t: Translate): string {
  const text = last.text.replace(/\s+/g, ' ').trim();
  if (text !== '') return text;
  return t(`tasks.last.kind.${last.kind}`);
}
