import type { AgentInfo, TaskLast, TaskRecord } from '@yes-chef/core/api';
import type { Language, Translate } from '../i18n';

const SECOND = 1000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

export function taskTriggerText(trigger: TaskRecord['trigger'], t: Translate) {
  const { on, selection } = trigger;
  const kind = on === 'manual' && selection ? 'list' : on;
  const label = t(`triggerType.${kind}`);
  return selection?.mode === 'batch' ? t('tasks.batch', { label, count: selection.ids.length }) : label;
}

export function formatDateTime(iso: string, language: Language, timeZone?: string): string {
  return new Intl.DateTimeFormat(language, { dateStyle: 'medium', timeStyle: 'short', timeZone }).format(new Date(iso));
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

const yearIfOther = (date: Date, now: number, timeZone?: string) => {
  const format = timeZone ? new Intl.DateTimeFormat('en', { year: 'numeric', timeZone }) : null;
  const same = format ? format.format(date) === format.format(now) : date.getFullYear() === new Date(now).getFullYear();
  return same ? {} : { year: 'numeric' as const };
};

export function formatRelative(iso: string, now: number, t: Translate, language: Language, timeZone?: string): string {
  const date = new Date(iso);
  const diff = now - date.getTime();
  if (diff < MINUTE) return t('tasks.time.now');
  if (diff < HOUR) {
    return t('tasks.time.minutes', { count: Math.floor(diff / MINUTE) });
  }
  if (diff < DAY) {
    return t('tasks.time.hours', { count: Math.floor(diff / HOUR) });
  }
  return new Intl.DateTimeFormat(language, {
    ...yearIfOther(date, now, timeZone),
    month: 'short',
    day: 'numeric',
    timeZone,
  }).format(date);
}

export function isSameDay(iso: string, now: number, timeZone?: string): boolean {
  // Called once per task in the dashboard. Local date formatting is unnecessary for local dates
  if (!timeZone) return new Date(iso).toDateString() === new Date(now).toDateString();
  const day = new Intl.DateTimeFormat('en-CA', { year: 'numeric', month: '2-digit', day: '2-digit', timeZone });
  return day.format(new Date(iso)) === day.format(now);
}

export function formatFinishedAt(iso: string, now: number, language: Language, timeZone?: string): string {
  const date = new Date(iso);
  const time = { hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone } as const;
  if (isSameDay(iso, now, timeZone)) {
    return new Intl.DateTimeFormat(language, time).format(date);
  }
  return new Intl.DateTimeFormat(language, {
    ...yearIfOther(date, now, timeZone),
    month: 'numeric',
    day: 'numeric',
    ...time,
  }).format(date);
}

const USD = new Intl.NumberFormat('en-US', {
  style: 'currency',
  currency: 'USD',
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

/**
 * Cost (in US dollars): `$0.42` formatted to two decimal places. If greater than 0 but less than 0.01, it is
 * `<$0.01`. The amount is an estimate based on API pricing. `tasks.cost.title` explains this to the user.
 */
export function formatCost(usd: number): string {
  if (usd > 0 && usd < 0.01) return '<$0.01';
  return USD.format(usd);
}

/** Progress to be displayed on the card */
export interface ProgressPosition {
  done: number;
  position: number;
  total: number;
}

export function progressOf(task: Pick<TaskRecord, 'progress' | 'current'>): ProgressPosition | null {
  const { progress } = task;
  if (!progress || progress.total <= 0) return null;
  const total = progress.total;
  const done = Math.min(Math.max(progress.done, 0), total);
  const position = task.current?.done ? done : Math.min(done + 1, total);
  return { done, position, total };
}

export function modelLabel(agents: readonly AgentInfo[] | undefined, agent: string | undefined, model: string): string {
  if (!agents) return model;
  const own = agents.find((item) => item.id === agent);
  for (const item of own ? [own, ...agents] : agents) {
    const found = item.models.find((option) => option.id === model);
    if (found) return found.label;
  }
  return model;
}

export function lastText(last: TaskLast, t: Translate): string {
  const text = last.text.replace(/\s+/g, ' ').trim();
  if (text !== '') return text;
  return last.kind === 'text' ? t('tasks.last.screen') : t(`tasks.last.kind.${last.kind}`);
}
