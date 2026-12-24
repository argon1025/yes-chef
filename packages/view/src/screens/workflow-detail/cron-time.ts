import type { CronPause } from '@yes-chef/core/api';
import type { Translate } from '../../i18n';
import { formatDuration } from '../../tasks/model';

export const two = (n: number) => String(n).padStart(2, '0');
export function hm(date: Date, seconds = false) {
  return [two(date.getHours()), two(date.getMinutes()), ...(seconds ? [two(date.getSeconds())] : [])].join(':');
}

export function dateStamp(date: Date, now: Date, t: Translate, seconds = false) {
  const time = hm(date, seconds);
  if (date.toDateString() === now.toDateString()) return time;
  const tomorrow = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
  const day =
    date.toDateString() === tomorrow.toDateString()
      ? t('screen.detail.cron.tomorrow')
      : [date.getFullYear() !== now.getFullYear() && date.getFullYear(), date.getMonth() + 1, date.getDate()]
          .filter(Boolean)
          .join('/');
  return day + ' ' + time;
}

export function relativeTime(when: Date, now: Date, t: Translate) {
  const delta = when.getTime() - now.getTime();
  const minutes = Math.abs(delta) / 60_000;
  if (minutes < 1) return t(delta > 0 ? 'screen.detail.cron.soon' : 'screen.detail.cron.just');
  const rounded = delta > 0 ? Math.ceil(minutes) : Math.floor(minutes);
  const duration =
    rounded >= 14400 ? t('tasks.duration.d', { d: Math.floor(rounded / 1440) }) : formatDuration(rounded * 60_000, t);
  return t(delta > 0 ? 'screen.detail.cron.later' : 'screen.detail.cron.ago', { duration });
}

export function activePause(pause: CronPause | null, now: Date) {
  return pause?.endAt && Date.parse(pause.endAt) <= now.getTime() ? null : pause;
}

export function localTime(date: Date) {
  return new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
}

export function parsePoint(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}T([01]\d|2[0-3]):[0-5]\d$/.test(value)) return null;
  const date = new Date(value);
  // Reject dates normalized by Date, including non-existent local times during a DST transition.
  if (!Number.isFinite(date.getTime()) || localTime(date) !== value) return null;
  return date;
}
