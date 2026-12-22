import type { AgentUsage, UsageWindow } from '@yes-chef/core/api';
import { useAgentUsage } from '../api';
import { useLanguage, useT, type Translate } from '../i18n';
import { useNow } from '../tasks';
import { formatDateTime, formatDuration } from '../tasks/model';
import { AgentIcon, Icons, usePopup } from '../ui';

const WEEK = 7 * 24 * 60;

function periodName(minutes: number | null, t: Translate) {
  if (minutes === null) return t('usage.window');
  return minutes === WEEK ? t('usage.week') : formatDuration(minutes * 60_000, t);
}

function remaining(window: UsageWindow) {
  return Number((100 - window.usedPercent).toFixed(1));
}

function Meter({ limit }: { limit: UsageWindow }) {
  return (
    <span className="w-usage-meter" aria-hidden="true">
      <span style={{ width: remaining(limit) + '%' }} />
    </span>
  );
}

function service(name: 'Claude' | 'Codex', data: AgentUsage | null | undefined) {
  if (!data?.windows.length) return null;
  const limits = data.windows.filter((window) => !window.model);
  const plan = data.plan?.replaceAll('_', ' ').replace(/\b[a-z]/g, (letter) => letter.toUpperCase());
  return { id: name.toLowerCase(), name, plan, limits, windows: data.windows };
}

type Service = NonNullable<ReturnType<typeof service>>;

export function AgentUsageBar() {
  const claude = useAgentUsage('claude');
  const codex = useAgentUsage('codex');
  const services = [
    service('Claude', claude.isSuccess ? claude.data : null),
    service('Codex', codex.isSuccess ? codex.data : null),
  ].filter((provider) => provider !== null);
  if (!services.length) return null;

  return (
    <UsageSummary
      services={services}
      busy={claude.isFetching || codex.isFetching}
      refresh={() => {
        void claude.refetch();
        void codex.refetch();
      }}
    />
  );
}

function UsageSummary({ services, busy, refresh }: { services: Service[]; busy: boolean; refresh(): void }) {
  const t = useT();
  const popup = usePopup('dialog');
  const summary = services.map(({ name, limits }) => {
    const values = limits.map((limit) => periodName(limit.minutes, t) + ' ' + remaining(limit) + '%');
    return [name, ...values].join(' · ');
  });
  return (
    <div {...popup.container} className="w-usage">
      <button
        {...popup.trigger}
        type="button"
        className="w-usage-button"
        aria-label={[t('usage.detail'), t('usage.remaining'), ...summary].join(', ')}
        title={t('usage.open')}
      >
        <span className="w-usage-title">{t('usage.remaining')}</span>
        {services.map(({ id, name, limits }) => (
          <span key={id} className="w-usage-row">
            <AgentIcon agent={id} size={15} />
            <span className="w-usage-name">{name}</span>
            {limits.map((limit, i) => (
              <span key={i} className="w-usage-value">
                <span>{periodName(limit.minutes, t)}</span>
                <Meter limit={limit} />
                <b>{remaining(limit)}%</b>
              </span>
            ))}
          </span>
        ))}
      </button>
      {popup.open && (
        <div
          {...popup.panel}
          aria-label={t('usage.detail')}
          className="w-menu w-usage-panel absolute bottom-full left-0 z-50 mb-1 max-h-[65vh] w-84 max-w-[calc(100vw-30px)] overflow-y-auto p-3 outline-none"
        >
          <div className="flex items-center gap-1.5 font-semibold">
            {t('usage.detail')}
            <span className="text-w-sm font-normal text-w-fg-3">· {t('usage.remaining')}</span>
            <button
              type="button"
              className="w-side-icon ml-auto"
              aria-label={t('usage.refresh')}
              title={t('usage.refresh')}
              aria-disabled={busy}
              onClick={() => {
                if (!busy) refresh();
              }}
            >
              <Icons.RefreshCw size={14} className={busy ? 'motion-safe:animate-spin' : undefined} />
            </button>
          </div>
          <div className="grid grid-cols-[auto_1fr_auto_auto] gap-x-2">
            {services.map(({ id, name, windows, plan }) => (
              <div
                key={id}
                className="col-span-full mt-2.5 grid grid-cols-subgrid gap-y-1.5 border-t border-w-line pt-2.5"
              >
                <div className="col-span-full mb-0.5 flex min-w-0 items-center gap-1.5 font-semibold">
                  <AgentIcon agent={id} />
                  {name}
                  {plan && (
                    <span className="truncate text-w-sm font-normal text-w-fg-3" title={plan}>
                      · {plan}
                    </span>
                  )}
                </div>
                {windows.map((window, index) => (
                  <div key={index} className="col-span-full grid grid-cols-subgrid items-center text-w-sm">
                    <span className="max-w-20 truncate" title={window.model}>
                      {window.model ?? periodName(window.minutes, t)}
                    </span>
                    <Meter limit={window} />
                    <span className="text-right font-semibold tabular-nums">{remaining(window)}%</span>
                    {window.resetsAt && <ResetTime at={window.resetsAt} />}
                  </div>
                ))}
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

function ResetTime({ at }: { at: string }) {
  const now = useNow();
  const t = useT();
  const exact = t('usage.reset', { time: formatDateTime(at, useLanguage()) });
  const ms = Date.parse(at) - now;
  return (
    <time className="text-right text-w-xs text-w-fg-3" dateTime={at} title={exact}>
      {ms > 0 ? t('usage.resetIn', { time: formatDuration(ms, t) }) : exact}
    </time>
  );
}
