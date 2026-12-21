import { useMemo, useState, type ReactNode } from 'react';
import { useLanguage, useT } from '../../i18n';
import { useNow } from '../../tasks';
import { formatDateTime, formatDuration } from '../../tasks/model';
import { Icons } from '../../ui';

export function Heading({
  icon,
  title,
  count,
  children,
}: {
  icon: ReactNode;
  title: string;
  count: number;
  children?: ReactNode;
}) {
  return (
    <div className="db-heading">
      <span className="db-glyph">{icon}</span>
      <h2>{title}</h2>
      <b>{count}</b>
      {children && <div className="db-aside">{children}</div>}
    </div>
  );
}

export function Page<T>({
  items,
  size,
  name,
  children,
}: {
  items: T[];
  size: number;
  name: string;
  children: (rows: T[]) => ReactNode;
}) {
  const t = useT();
  const [index, setIndex] = useState(0);
  const total = Math.ceil(items.length / size);
  const page = Math.min(index, Math.max(0, total - 1));
  // A stream update can remove the last item on the current page.
  if (page !== index) setIndex(page);
  if (total < 2) return children(items);
  const start = Math.max(0, Math.min(page - 1, total - 3));
  return (
    <>
      <div style={{ minHeight: `calc(var(--row-height, 0px) * ${size} + var(--extra-height, 0px))` }}>
        {children(items.slice(page * size, (page + 1) * size))}
      </div>
      <nav className="db-pager" aria-label={t('screen.dashboard.pages', { name })} title={`${page + 1} / ${total}`}>
        <button
          type="button"
          aria-label={t('screen.dashboard.previous', { name })}
          onClick={() => setIndex(page - 1)}
          disabled={page === 0}
        >
          <Icons.ChevronLeft size={14} />
        </button>
        {Array.from({ length: Math.min(3, total) }, (_, i) => start + i).map((n) => (
          <button
            key={n}
            type="button"
            aria-label={t('screen.dashboard.page', { name, page: n + 1 })}
            aria-current={n === page ? 'page' : undefined}
            onClick={() => setIndex(n)}
          >
            {n + 1}
          </button>
        ))}
        <button
          type="button"
          aria-label={t('screen.dashboard.next', { name })}
          onClick={() => setIndex(page + 1)}
          disabled={page + 1 === total}
        >
          <Icons.ChevronRight size={14} />
        </button>
      </nav>
    </>
  );
}

const relative = { ko: new Intl.RelativeTimeFormat('ko'), en: new Intl.RelativeTimeFormat('en', { style: 'short' }) };

function ago(ms: number, formatter: Intl.RelativeTimeFormat, now: string) {
  const minutes = Math.floor(ms / 60000);
  if (minutes < 1) return now;
  if (minutes < 60) return formatter.format(-minutes, 'minute');
  if (minutes < 1440) return formatter.format(-Math.floor(minutes / 60), 'hour');
  return formatter.format(-Math.floor(minutes / 1440), 'day');
}

export function Time({ iso, elapsed = false }: { iso: string; elapsed?: boolean }) {
  const t = useT();
  const language = useLanguage();
  const title = useMemo(() => formatDateTime(iso, language), [iso, language]);
  const ms = useNow() - Date.parse(iso);
  return (
    <time dateTime={iso} title={title}>
      {elapsed ? formatDuration(ms, t) : ago(ms, relative[language], t('screen.dashboard.now'))}
    </time>
  );
}
