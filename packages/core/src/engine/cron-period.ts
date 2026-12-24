import { CoreError, diagnostic } from '../errors.js';
import type { CronPause } from '../records.js';
import type { CronCalendar } from '../triggers/types.js';
import type { CronPeriod, CronPreview } from './contracts.js';

const PREVIEW_LIMIT = 10_000;

export function pausedAt(pause: CronPause | null, time: string) {
  return !!pause && pause.startAt <= time && (pause.endAt === null || time < pause.endAt);
}

export function nextEligible(calendar: CronCalendar | null, now: string, pause: CronPause | null) {
  if (!calendar) return null;
  const next = calendar.nextRun(new Date(now))?.toISOString() ?? null;
  if (!next || !pause || !pausedAt(pause, next)) return next;
  // nextRun is exclusive. The first occurrence exactly at endAt is eligible.
  return pause.endAt ? (calendar.nextRun(new Date(Date.parse(pause.endAt) - 1))?.toISOString() ?? null) : null;
}

function invalidPeriod(): never {
  throw new CoreError('INVALID', diagnostic('CRON_PERIOD', 'Choose a valid start and a later end for the pause.'));
}

function resolve(calendar: CronCalendar, now: Date, period: CronPeriod): CronPause {
  if (typeof period === 'object') {
    const start = Date.parse(period.startAt);
    const end = period.endAt === null ? null : Date.parse(period.endAt);
    if (!Number.isFinite(start) || (end !== null && (!Number.isFinite(end) || end <= start))) invalidPeriod();
    return { startAt: new Date(start).toISOString(), endAt: end === null ? null : new Date(end).toISOString() };
  }
  const startAt = now.toISOString();
  if (period === 'hold') return { startAt, endAt: null };
  if (period === 'hour') return { startAt, endAt: new Date(+now + 3_600_000).toISOString() };
  if (period === 'today') {
    const end = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
    return { startAt, endAt: end.toISOString() };
  }
  const first = calendar.nextRun(now);
  if (!first) throw new CoreError('INVALID', diagnostic('CRON_EMPTY', 'There are no scheduled runs in this period.'));
  // A finite expression may have only one remaining occurrence.
  const end = calendar.nextRun(first) ?? new Date(+first + 1000);
  return { startAt, endAt: end.toISOString() };
}

export function previewPeriod(
  calendar: CronCalendar,
  now: string,
  period: CronPeriod,
  saved: CronPause | null,
): CronPreview {
  const pause = resolve(calendar, new Date(now), period);
  if (pause.endAt === null) return { pause, firstAt: null, count: null, more: false };
  if (pause.endAt <= now) invalidPeriod();
  // An edit to an active pause keeps the original start for the total count.
  const from = Date.parse(pause.startAt) - 1;
  const after = saved?.startAt === pause.startAt ? from : Math.max(from, Date.parse(now));
  let count = 0;
  let firstAt: string | null = null;
  for (const time of calendar.enumerate(new Date(after))) {
    const at = time.toISOString();
    if (at >= pause.endAt) break;
    firstAt ??= at;
    if (count === PREVIEW_LIMIT) return { pause, firstAt, count, more: true };
    count++;
  }
  return { pause, firstAt, count, more: false };
}
