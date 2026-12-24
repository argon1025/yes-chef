import type { CronStatus } from '@yes-chef/core/api';
import type { ReactNode, SyntheticEvent } from 'react';
import { useT } from '../../i18n';
import { useNow } from '../../tasks';
import { Button, CopyButton, Icons, NodeBadge, Spinner } from '../../ui';
import { cliCommand, scheduleLabel } from '../../workflow';
import { CronHistory } from './CronHistory';
import { activePause, dateStamp, relativeTime } from './cron-time';
import type { TriggerEntry } from './triggers';

const icons = { manual: Icons.Keyboard, list: Icons.ListChecks, cron: Icons.CalendarClock, cli: Icons.Terminal };
const stop = (e: SyntheticEvent) => e.stopPropagation();

interface Props {
  workflowId: string;
  entry: TriggerEntry;
  open(): void;
  status?: CronStatus;
  disabled?: boolean;
  multipleCli?: boolean;
  retry?: () => void;
}

function Header({ entry, children }: { entry: TriggerEntry; children?: ReactNode }) {
  const t = useT();
  const { description, trigger } = entry;
  const Icon = icons[trigger.on];
  const text =
    trigger.on === 'cron'
      ? [description, scheduleLabel(trigger.cron ?? '', t)].filter(Boolean).join(' · ')
      : (description ?? t(trigger.on === 'cli' ? 'screen.detail.trigger.cli' : `trigger.mode.${trigger.on}`));
  return (
    <div className="wct-head">
      <NodeBadge kind="trigger">
        <Icon size={16} strokeWidth={1.85} aria-hidden="true" />
      </NodeBadge>
      <div className="min-w-0">
        <div className="wct-title" title={entry.label}>
          {entry.label}
        </div>
        <div className="wct-desc" title={[text, trigger.cron].filter(Boolean).join(' · ')}>
          {text}
        </div>
      </div>
      {children}
    </div>
  );
}

export function TriggerCard({ workflowId, entry, open, status, retry, disabled, multipleCli }: Props) {
  const t = useT();
  const { trigger } = entry;
  const command = cliCommand(workflowId, multipleCli ? trigger.id : undefined);
  return (
    <div
      className="wct-entry nodrag nopan"
      data-entry={trigger.on}
      onClick={stop}
      onDoubleClick={stop}
      onKeyDown={stop}
    >
      {disabled ? (
        <>
          <Header entry={entry} />
          <div className="wct-body">
            <Button className="wct-start" disabled title={t('screen.detail.trigger.invalid')}>
              {t('screen.detail.trigger.disabled')}
            </Button>
          </div>
        </>
      ) : trigger.on === 'cron' ? (
        status ? (
          <CronCard entry={entry} status={status} open={open} />
        ) : (
          <>
            <Header entry={entry} />
            <div className="wct-body wct-auto flex flex-col items-center justify-center gap-2">
              {retry ? (
                <>
                  <span role="alert">{t('screen.detail.cron.loadFailed')}</span>
                  <Button onClick={retry}>{t('common.retry')}</Button>
                </>
              ) : (
                <Spinner />
              )}
            </div>
          </>
        )
      ) : (
        <>
          <Header entry={entry} />
          <div className="wct-body">
            {trigger.on === 'cli' ? (
              <div className="wct-command">
                <code title={command}>{command}</code>
                <CopyButton text={command} label={t('screen.detail.trigger.copyCli')} />
              </div>
            ) : (
              <Button
                className="wct-start"
                variant="primary"
                aria-haspopup="dialog"
                onClick={open}
                aria-description={entry.title}
              >
                {trigger.on === 'manual' ? <Icons.Play size={14} /> : <Icons.ListChecks size={15} />}
                {t(trigger.on === 'manual' ? 'screen.detail.trigger.manual' : 'screen.detail.trigger.list')}
              </Button>
            )}
          </div>
        </>
      )}
    </div>
  );
}

function CronCard({ entry, status, open }: { entry: TriggerEntry; status: CronStatus; open(): void }) {
  const t = useT();
  const now = new Date(useNow());
  const { recent, runningAt, lastRunAt, nextRunAt } = status;
  const pause = activePause(status.pause, now);
  const during = pause && Date.parse(pause.startAt) <= now.getTime();
  const held = during && !pause.endAt;
  const boundary = pause && (during ? pause.endAt : pause.startAt);
  const seconds = (entry.trigger.cron?.trim().split(/\s+/).length ?? 0) > 5;
  const dated = boundary && new Date(boundary).toDateString() !== now.toDateString();
  const action = held
    ? t('screen.detail.cron.resume')
    : boundary
      ? t(during ? 'screen.detail.cron.until' : 'screen.detail.cron.from', {
          time: dateStamp(new Date(boundary), now, t, seconds),
        })
      : t('screen.detail.cron.skip');
  const last = runningAt ?? lastRunAt;
  const result = runningAt ? undefined : recent.findLast((item) => item.scheduledAt === lastRunAt)?.result;
  const failed = result?.kind === 'failed';
  const note = failed
    ? t('screen.detail.cron.failed')
    : result?.kind === 'completed' && result.created
      ? t('screen.detail.cron.created', { count: result.created })
      : undefined;
  const stacked =
    seconds ||
    [last, nextRunAt].some(
      (time) =>
        time &&
        (Math.abs(Date.parse(time) - now.getTime()) >= 3_600_000 ||
          new Date(time).toDateString() !== now.toDateString()),
    );
  return (
    <>
      <Header entry={entry}>
        <Button
          className={held ? 'wct-skip wct-resume' : 'wct-skip'}
          onClick={open}
          aria-haspopup="dialog"
          data-planned={!!boundary || undefined}
          data-longstamp={dated || undefined}
          title={pause ? [action, t('screen.detail.cron.change')].join(' · ') : t('screen.detail.cron.pauseTitle')}
        >
          {held ? <Icons.Play size={14} /> : !pause && <Icons.SkipForward size={14} />}
          {action}
          {pause && !dated && <Icons.ChevronDown size={13} />}
        </Button>
      </Header>
      <div className="wct-body wct-auto" data-stacked={stacked || undefined}>
        <div className="wct-metrics" aria-live="polite" aria-atomic="true">
          <Metric now={now} time={last} seconds={seconds} side="last" busy={!!runningAt} note={note} failed={failed} />
          {held ? (
            <div className="wct-metric wct-held">
              <div className="wct-caption">{t('screen.detail.cron.next')}</div>
              <div className="wct-when">
                <Icons.Pause size={15} />
                <strong>{t('screen.detail.cron.paused')}</strong>
              </div>
            </div>
          ) : (
            <Metric now={now} time={nextRunAt} seconds={seconds} side="next" />
          )}
        </div>
        <CronHistory recent={recent} now={now} seconds={seconds} />
      </div>
    </>
  );
}

function Metric({
  side,
  time,
  now,
  seconds,
  note,
  failed,
  busy,
}: {
  side: 'last' | 'next';
  time: string | null;
  now: Date;
  seconds: boolean;
  note?: string;
  failed?: boolean;
  busy?: boolean;
}) {
  const t = useT();
  const when = time ? new Date(time) : null;
  const relative = busy ? t('status.running') : when ? relativeTime(when, now, t) : '—';
  return (
    <div
      className="wct-metric"
      data-kind={failed ? 'failed' : note ? 'made' : undefined}
      data-long={relative.length > 6 || undefined}
    >
      <div className="wct-caption">
        <span>{t(side === 'last' ? 'screen.detail.cron.last' : 'screen.detail.cron.next')}</span>
        {note && <small title={note}>{note}</small>}
      </div>
      <div className="wct-when">
        {busy && <Icons.LoaderCircle className="wct-spin" size={15} aria-hidden="true" />}
        <strong>{relative}</strong>
        {when && <time dateTime={when.toISOString()}>{dateStamp(when, now, t, seconds)}</time>}
      </div>
    </div>
  );
}
