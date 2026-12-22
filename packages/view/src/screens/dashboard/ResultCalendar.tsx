import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useLanguage, useT } from '../../i18n';
import { REASON_TONE } from '../../status';
import { useToday } from '../../tasks';
import { Icons } from '../../ui';
import { outcomes, resultName, type Entry } from './activity';

type Props = { days: Map<number, Entry[]>; selected?: number; onSelect: (day?: number) => void };

type Tip = { day: number; anchor: HTMLElement };
const levels = [0, 1, 2, 3, 4];
const weekdays = [1, 3, 5];

function calendar(today: number) {
  const date = new Date(today);
  // Walk local dates so daylight saving changes never shift a cell to the next day.
  date.setDate(date.getDate() - date.getDay() - 52 * 7);
  return Array.from({ length: 53 }, () => {
    const week: number[] = [];
    for (let i = 0; i < 7 && date.getTime() <= today; i++) {
      week.push(date.getTime());
      date.setDate(date.getDate() + 1);
    }
    return week;
  });
}

const Weeks = memo(function Weeks({ days, selected, onSelect, show }: Props & { show: (tip?: Tip) => void }) {
  const t = useT();
  const lang = useLanguage();
  const today = useToday();
  const weeks = useMemo(() => calendar(today), [today]);
  const month = new Intl.DateTimeFormat(lang, { month: 'short' });
  const weekday = new Intl.DateTimeFormat(lang, { weekday: 'short' });
  const date = new Intl.DateTimeFormat(lang, { dateStyle: 'medium' });
  const latest = weeks.flat().findLast((day) => days.has(day));
  return (
    <div
      className="db-weeks"
      onPointerLeave={() => show(undefined)}
      onBlur={() => show(undefined)}
      onKeyDown={(e) => {
        if (e.key === 'Escape') show(undefined);
        if (!(e.target instanceof HTMLButtonElement) || !e.key.startsWith('Arrow')) return;
        const buttons = Array.from(e.currentTarget.querySelectorAll('button')).filter(
          (el) => el.checkVisibility?.() !== false,
        );
        const step = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : -1;
        buttons[buttons.indexOf(e.target) + step]?.focus();
        e.preventDefault();
      }}
    >
      <div className="db-weekdays" aria-hidden>
        {weekdays.map((n) => (
          <span key={n} style={{ gridRow: n + 2 }}>
            {weekday.format(weeks[0]![n])}
          </span>
        ))}
      </div>
      {weeks.map((week) => {
        const first = week.find((day) => new Date(day).getDate() === 1);
        return (
          <div key={week[0]} className="db-week">
            <span aria-hidden>{first !== undefined && month.format(first)}</span>
            {week.map((day) => {
              const count = days.get(day)?.length ?? 0;
              const level = count ? Math.min(4, 1 + Math.floor(Math.log2(count))) : 0;
              const props = {
                className: 'db-day',
                'data-level': level,
                onPointerEnter: (e: React.PointerEvent<HTMLElement>) => show({ day, anchor: e.currentTarget }),
              };
              return count ? (
                <button
                  {...props}
                  key={day}
                  type="button"
                  aria-label={date.format(day) + ' · ' + t('screen.dashboard.taskCount', { count })}
                  tabIndex={day === latest ? 0 : -1}
                  aria-pressed={selected === day}
                  onFocus={(e) => show({ day, anchor: e.currentTarget })}
                  onClick={() => onSelect(day === selected ? undefined : day)}
                />
              ) : (
                <i key={day} {...props} aria-hidden />
              );
            })}
          </div>
        );
      })}
    </div>
  );
});

export function ResultCalendar({ days, selected, onSelect }: Props) {
  const t = useT();
  const lang = useLanguage();
  const date = new Intl.DateTimeFormat(lang, { dateStyle: 'medium' });
  const [tip, show] = useState<Tip>();
  const root = useRef<HTMLDivElement>(null);
  const bubble = useRef<HTMLDivElement>(null);
  const current = tip && days.get(tip.day);
  useLayoutEffect(() => {
    const element = bubble.current;
    if (!tip || !element || !root.current) return;
    const bounds = root.current.getBoundingClientRect();
    const gap = 8;
    const anchor = tip.anchor.getBoundingClientRect();
    const { width, height } = element.getBoundingClientRect();
    const above = anchor.top - gap - height;
    const left = anchor.left + (anchor.width - width) / 2;
    element.style.left = Math.max(bounds.left, Math.min(left, bounds.right - width)) + 'px';
    element.style.top = (above >= gap ? above : anchor.bottom + gap) + 'px';
  }, [tip, current, lang]);
  useEffect(() => {
    if (!tip) return;
    const close = () => show(undefined);
    window.addEventListener('scroll', close, true);
    window.addEventListener('resize', close);
    return () => {
      window.removeEventListener('scroll', close, true);
      window.removeEventListener('resize', close);
    };
  }, [tip]);

  return (
    <div ref={root} className="db-calendar" role="group" aria-label={t('screen.dashboard.calendar')}>
      <Weeks days={days} selected={selected} onSelect={onSelect} show={show} />
      <div className="db-scale">
        {selected !== undefined && (
          <button type="button" aria-label={t('screen.dashboard.clearDay')} onClick={() => onSelect()}>
            {date.format(selected)} <Icons.X size={12} />
          </button>
        )}
        <span>{t('screen.dashboard.less')}</span>
        {levels.map((level) => (
          <i className="db-day" key={level} data-level={level} />
        ))}
        <span>{t('screen.dashboard.more')}</span>
      </div>
      {tip &&
        createPortal(
          <div role="tooltip" className="db-peek" ref={bubble}>
            <p>
              {date.format(tip.day)} · {t('screen.dashboard.taskCount', { count: current?.length ?? 0 })}
            </p>
            {current && (
              <div>
                {outcomes.map((reason) => {
                  const count = current.filter(({ task }) => task.reason === reason).length;
                  return (
                    count > 0 && (
                      <span key={reason} data-tone={REASON_TONE[reason]}>
                        {resultName(t, reason)} {count}
                      </span>
                    )
                  );
                })}
              </div>
            )}
          </div>,
          document.body,
        )}
    </div>
  );
}
