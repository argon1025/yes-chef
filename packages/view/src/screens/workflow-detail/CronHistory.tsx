import type { CronResult, CronStatus } from '@yes-chef/core/api';
import { useId, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useT, type Translate } from '../../i18n';
import { dateStamp, hm } from './cron-time';

const CELLS = 18;

function describe(result: CronResult, t: Translate) {
  if (result.kind === 'skipped')
    return {
      kind: 'skip',
      label: t('screen.detail.cron.skipped'),
      reason: t(result.reason === 'paused' ? 'screen.detail.cron.paused' : 'screen.detail.cron.busy'),
    };
  if (result.kind === 'failed')
    return {
      kind: 'failed',
      label:
        result.created || result.failed > 1
          ? t('screen.detail.cron.partial', { created: result.created, failed: result.failed })
          : t('screen.detail.cron.failed'),
      reason: t(result.error),
    };
  return result.created
    ? { kind: 'made', label: t('screen.detail.cron.made', { count: result.created }) }
    : { kind: 'empty', label: t('screen.detail.cron.empty') };
}

interface Tip {
  cell: HTMLElement;
  scheduledAt: string;
}

function Tooltip({
  id,
  tip,
  stamp,
  detail,
  onClose,
}: {
  id: string;
  tip: Tip;
  stamp: string;
  detail: ReturnType<typeof describe>;
  onClose(): void;
}) {
  const box = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const element = box.current!;
    const rect = tip.cell.getBoundingClientRect();
    const track = tip.cell.parentElement!.getBoundingClientRect();
    const { width, height } = element.getBoundingClientRect();
    const centered = rect.left + (rect.width - width) / 2;
    const inside = track.width >= width ? Math.max(track.left, Math.min(track.right - width, centered)) : centered;
    element.style.left = Math.max(8, Math.min(innerWidth - width - 8, inside)) + 'px';
    const top = rect.bottom + height + 12 <= innerHeight ? rect.bottom + 2 : rect.top - height - 2;
    element.style.top = Math.max(8, Math.min(top, innerHeight - height - 8)) + 'px';
  }, [tip, stamp, detail.label, detail.reason]);
  useLayoutEffect(() => {
    const events = new AbortController();
    const options = { signal: events.signal, capture: true };
    for (const name of ['resize', 'scroll', 'wheel', 'blur']) window.addEventListener(name, onClose, options);
    window.addEventListener(
      'pointerdown',
      (event) => {
        if (event.target instanceof Node && !tip.cell.parentElement?.contains(event.target)) onClose();
      },
      options,
    );
    window.addEventListener(
      'keydown',
      (event) => {
        if (event.key === 'Escape') onClose();
      },
      options,
    );
    return () => events.abort();
  }, [tip, onClose]);
  return createPortal(
    <div role="tooltip" id={id} className="wct-hover" ref={box}>
      <div className="wct-hover-row">
        <i data-kind={detail.kind} aria-hidden="true" />
        <time dateTime={tip.scheduledAt}>{stamp}</time>
        <span aria-hidden="true">·</span>
        <strong>{detail.label}</strong>
      </div>
      {detail.reason && <div className="wct-hover-reason">{detail.reason}</div>}
    </div>,
    document.body,
  );
}

export function CronHistory({ recent, now, seconds }: { recent: CronStatus['recent']; now: Date; seconds: boolean }) {
  const t = useT();
  const id = useId();
  const [tip, show] = useState<Tip | null>(null);
  const bars = useRef<HTMLDivElement>(null);
  const padding = CELLS - recent.length;
  const index = recent.findIndex((row) => row.scheduledAt === tip?.scheduledAt);
  const active = recent[index];
  const first = recent[0],
    last = recent.at(-1);
  const pick = (i: number) => {
    const row = recent[i],
      cell = bars.current?.children[i + padding];
    if (row && cell instanceof HTMLElement) show({ scheduledAt: row.scheduledAt, cell });
  };
  return (
    <div className="wct-chart">
      <div
        ref={bars}
        className="wct-bars w-focus"
        role="img"
        tabIndex={last ? 0 : undefined}
        aria-label={
          last ? t('screen.detail.cron.history', { count: recent.length }) : t('screen.detail.cron.noHistory')
        }
        aria-describedby={active ? id : undefined}
        onMouseLeave={() => show(null)}
        onBlur={() => show(null)}
        onFocus={() => pick(recent.length - 1)}
        onKeyDown={(event) => {
          const next = {
            Home: 0,
            End: recent.length - 1,
            ArrowLeft: index < 0 ? recent.length - 1 : Math.max(0, index - 1),
            ArrowRight: Math.min(recent.length - 1, index + 1),
          };
          if (!Object.hasOwn(next, event.key) && event.key !== 'Escape') return;
          event.preventDefault();
          event.stopPropagation();
          if (event.key === 'Escape') show(null);
          else pick(next[event.key as keyof typeof next]);
        }}
      >
        {Array.from({ length: padding }, (_, i) => (
          <span key={i} className="wct-bar" data-kind="blank" onPointerEnter={() => show(null)} aria-hidden="true">
            <i />
          </span>
        ))}
        {recent.map(({ scheduledAt, result }, i) => (
          <span
            key={scheduledAt}
            data-kind={describe(result, t).kind}
            className="wct-bar"
            data-hover={i === index || undefined}
            aria-hidden="true"
            onPointerEnter={() => pick(i)}
            onPointerDown={() => pick(i)}
          >
            <i />
          </span>
        ))}
      </div>
      <div className="wct-axis" aria-hidden="true" style={{ visibility: active ? 'hidden' : 'visible' }}>
        <span>{first && first !== last && hm(new Date(first.scheduledAt), seconds)}</span>
        <span>{last && hm(new Date(last.scheduledAt), seconds)}</span>
      </div>
      {tip && active && (
        <Tooltip
          id={id}
          tip={tip}
          stamp={dateStamp(new Date(active.scheduledAt), now, t, seconds)}
          detail={describe(active.result, t)}
          onClose={() => show(null)}
        />
      )}
    </div>
  );
}
