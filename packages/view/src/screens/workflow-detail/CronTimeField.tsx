import type { KeyboardEvent, ReactNode } from 'react';
import { useLanguage, useT } from '../../i18n';
import { Icons } from '../../ui';
import { two } from './cron-time';

interface Props {
  now: Date;
  label: string;
  value: string;
  min: string;
  errorId?: string;
  onChange(value: string): void;
  children?: ReactNode;
}

export function CronTimeField({ now, label, value, min, errorId, onChange, children }: Props) {
  const t = useT();
  const language = useLanguage();
  const [day = '', raw = ''] = value.split('T');
  const date = new Date(day + 'T12:00');
  const year = date.getFullYear() !== now.getFullYear();
  const pretty = Number.isFinite(date.getTime())
    ? date.toLocaleDateString(language, {
        year: year ? 'numeric' : undefined,
        month: language === 'ko' ? 'numeric' : 'short',
        day: 'numeric',
        weekday: 'short',
      })
    : t('screen.detail.pause.chooseDay');

  function update(text: string, normalize = false) {
    let time = text.replace(/[^\d:]/g, '').slice(0, 5);
    if (/^\d{4}$/.test(time)) time = time.slice(0, 2) + ':' + time.slice(2);
    if (normalize && /^\d{1,2}$/.test(time)) time = time.padStart(2, '0') + ':00';
    if (normalize && /^\d{3}$/.test(time)) time = '0' + time.slice(0, 1) + ':' + time.slice(1);
    if (normalize && /^\d:\d\d$/.test(time)) time = '0' + time;
    if (time !== raw) onChange(day + 'T' + time);
  }
  function adjust(e: KeyboardEvent<HTMLInputElement>) {
    if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
    e.preventDefault();
    const target = e.currentTarget;
    const hours = (target.selectionStart ?? 0) < 3;
    const [h = 0, m = 0] = /^\d\d:\d\d$/.test(raw) ? raw.split(':').map(Number) : [];
    const delta = (e.shiftKey ? 10 : hours ? 60 : 1) * (e.key === 'ArrowUp' ? 1 : -1);
    const minutes = (h * 60 + m + delta + 1440) % 1440;
    update(two(Math.floor(minutes / 60)) + ':' + two(minutes % 60));
    requestAnimationFrame(() => target.setSelectionRange(hours ? 0 : 3, hours ? 2 : 5));
  }
  return (
    <div className="wct-field" data-invalid={!!errorId || undefined}>
      <div className="wct-period-label">
        <span className="w-label">{label}</span>
        {children}
      </div>
      <div className="wct-date-time">
        <label className="wct-day" title={t('screen.detail.pause.chooseDay')}>
          <Icons.CalendarDays size={14} aria-hidden="true" />
          <span aria-hidden="true" data-year={year || undefined}>
            {pretty}
          </span>
          <input
            type="date"
            aria-invalid={!!errorId}
            aria-describedby={errorId}
            aria-label={t('screen.detail.pause.date', { label })}
            min={min.slice(0, 10)}
            value={day}
            onChange={(e) => onChange(e.currentTarget.value + 'T' + raw)}
            onClick={(e) => {
              if (!e.currentTarget.showPicker) return;
              try {
                e.currentTarget.showPicker();
                e.preventDefault();
              } catch {
                /* Leave the browser's default picker in place. */
              }
            }}
          />
        </label>
        <span className="wct-input-line" />
        <input
          type="text"
          aria-invalid={!!errorId}
          aria-describedby={errorId}
          className="wct-time"
          placeholder="HH:mm"
          inputMode="numeric"
          aria-label={t('screen.detail.pause.time', { label })}
          title={t('screen.detail.pause.timeFormat')}
          autoComplete="off"
          value={raw}
          onChange={(e) => update(e.currentTarget.value)}
          onKeyDown={adjust}
          onBlur={(e) => update(e.currentTarget.value, true)}
          onFocus={(e) => e.currentTarget.select()}
          onClick={(e) => {
            if (e.detail === 1) e.currentTarget.select();
          }}
        />
      </div>
    </div>
  );
}
