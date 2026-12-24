import type { CronPause, CronPeriod, CronPreview, CronStatus, TriggerDefinition } from '@yes-chef/core/api';
import { useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react';
import { useCronPreview, useSetCronPause } from '../../api';
import { errorText, useLanguage, useT, type Translate } from '../../i18n';
import { useNow } from '../../tasks';
import { Button, Icons } from '../../ui';
import { Dialog } from '../../ui/Dialog';
import { scheduleLabel } from '../../workflow';
import { activePause, dateStamp, hm, localTime, parsePoint } from './cron-time';
import { CronTimeField } from './CronTimeField';

const options = ['once', 'hour', 'today', 'custom', 'hold'] as const;
type Mode = (typeof options)[number];
type Draft = { start: string; end: string };
type Validation = { period: CronPeriod | null; field?: keyof Draft; error?: string };

function customDraft(range: CronPause | null, now: Date): Draft {
  const start = range ? new Date(range.startAt) : now;
  const end = range?.endAt ? new Date(range.endAt) : new Date(now.getTime() + 3_600_000);
  return { start: localTime(start), end: localTime(end) };
}

function validate(draft: Draft, now: Date, saved: CronPause | null, t: Translate): Validation {
  const start = parsePoint(draft.start),
    end = parsePoint(draft.end);
  const invalid = (field: keyof Draft, error: string) => ({ period: null, field, error });
  if (!start || !end) return invalid(!start ? 'start' : 'end', t('screen.detail.pause.invalid'));
  // Preserve the exact saved instant when editing only the end of an active window.
  const original = saved && localTime(new Date(saved.startAt)) === draft.start;
  if (!original && draft.start < localTime(now))
    return invalid('start', t('screen.detail.pause.past', { time: hm(now) }));
  const startAt = original ? saved.startAt : start.toISOString();
  const endAt = saved?.endAt && localTime(new Date(saved.endAt)) === draft.end ? saved.endAt : end.toISOString();
  if (endAt <= startAt) return invalid('end', t('screen.detail.pause.order'));
  if (end <= now) return invalid('end', t('screen.detail.pause.ended'));
  return { period: { startAt, endAt } };
}

function Impact({ plan }: { plan: CronPreview }) {
  const t = useT();
  const language = useLanguage();
  return plan.count === null ? null : (
    <small className="wct-count" aria-live="polite">
      {t(plan.more ? 'screen.detail.pause.more' : 'screen.detail.pause.count', {
        count: plan.count.toLocaleString(language),
      })}
    </small>
  );
}

function PeriodSummary({ now, plan, seconds }: { now: Date; plan: CronPreview; seconds: boolean }) {
  const t = useT();
  const { startAt, endAt } = plan.pause;
  const start = new Date(startAt);
  const end = endAt ? new Date(endAt) : null;
  const from = dateStamp(start, now, t, seconds);
  const to = !end
    ? t('screen.detail.pause.untilResume')
    : start.toDateString() === end.toDateString()
      ? hm(end, seconds)
      : dateStamp(end, now, t, seconds);
  return (
    <section
      className="wct-summary"
      data-long={from.length + to.length > 14 || undefined}
      aria-label={t('screen.detail.pause.period')}
      aria-live="polite"
      aria-atomic="true"
    >
      <div className="wct-phase-key">
        <span className="wct-mark" aria-hidden="true">
          <Icons.Pause size={15} />
        </span>
        {t('screen.detail.pause.period')}
      </div>
      <div className="wct-phase-value">
        <span className="wct-actual">
          <time dateTime={startAt}>{from}</time>
          <span> – </span>
          {endAt ? <time dateTime={endAt}>{to}</time> : <span className="wct-until">{to}</span>}
        </span>
        <Impact plan={plan} />
      </div>
    </section>
  );
}

interface Props {
  workflowId: string;
  trigger: TriggerDefinition;
  status: CronStatus;
  name: string | null;
  onClose(): void;
}

export function CronDialog({ workflowId, trigger, status, name, onClose }: Props) {
  const t = useT();
  const now = new Date(useNow());
  const saved = activePause(status.pause, now);
  const running = saved && Date.parse(saved.startAt) <= now.getTime();
  const [edit, setEdit] = useState(false);
  const editing = edit || !saved;
  const [mode, setMode] = useState<Mode>('once');
  const [custom, setCustom] = useState<Draft | null>(null);
  const [updated, setUpdated] = useState(false);
  const form = useId();
  const errorId = useId();
  const tabs = useRef<HTMLDivElement>(null);
  const manage = useRef<HTMLDivElement>(null);
  const moveFocus = useRef(false);
  const fields = editing && mode === 'custom' && custom;
  const { period, field, error }: Validation = !editing
    ? { period: saved }
    : fields
      ? validate(fields, now, saved, t)
      : { period: mode === 'custom' ? null : mode };
  const preview = useCronPreview(workflowId, trigger.id, period);
  const change = useSetCronPause(workflowId, trigger.id);
  const plan = preview.data;
  const busy = change.isPending;
  const same =
    plan &&
    saved &&
    (plan.pause.startAt === saved.startAt || (mode === 'hold' && running)) &&
    plan.pause.endAt === saved.endAt;
  const empty = editing && plan?.count === 0;
  const stale = !!(
    editing &&
    plan?.firstAt &&
    plan.pause.startAt !== saved?.startAt &&
    Date.parse(plan.firstAt) <= now.getTime()
  );
  const { refetch } = preview;
  useEffect(() => {
    if (stale)
      void refetch().then((result) => {
        if (result.isSuccess) setUpdated(true);
      });
  }, [stale, refetch]);
  const problem =
    error ||
    (preview.error && errorText(t, preview.error)) ||
    (change.error && errorText(t, change.error)) ||
    (empty && t(mode === 'today' ? 'screen.detail.pause.noMore' : 'screen.detail.pause.empty'));
  const blocked = busy || preview.isFetching || stale || !!error || !!preview.error || !!empty || !plan || !!same;
  const title = !editing
    ? t(running ? 'screen.detail.pause.active' : 'screen.detail.pause.scheduled')
    : t(saved ? 'screen.detail.pause.edit' : 'screen.detail.cron.pauseTitle');

  function reset() {
    change.reset();
    setUpdated(false);
  }
  function choose(next: Mode) {
    if (next === mode || busy) return;
    if (next === 'custom' && !custom) setCustom(customDraft(plan?.pause ?? saved, now));
    setMode(next);
    reset();
  }
  function step(e: KeyboardEvent, index: number) {
    if (!['Home', 'End', 'ArrowRight', 'ArrowLeft'].includes(e.key)) return;
    e.preventDefault();
    const next =
      e.key === 'Home'
        ? 0
        : e.key === 'End'
          ? options.length - 1
          : (index + (e.key === 'ArrowRight' ? 1 : -1) + options.length) % options.length;
    choose(options[next]!);
    tabs.current?.querySelectorAll('button')[next]?.focus();
  }
  function toggleEdit(enter: boolean) {
    if (enter) {
      setCustom(customDraft(saved, now));
      setMode('custom');
    }
    moveFocus.current = true;
    reset();
    setEdit(enter);
  }
  useLayoutEffect(() => {
    if (!moveFocus.current) return;
    moveFocus.current = false;
    if (editing) tabs.current?.querySelector<HTMLElement>('[aria-pressed=true]')?.focus();
    else manage.current?.querySelector('button')?.focus();
  }, [editing]);

  function save(value: CronPreview | null) {
    if (busy || (value && blocked)) return;
    change.mutate(
      { pause: value?.pause ?? null, firstAt: value?.firstAt ?? undefined },
      {
        onSuccess: onClose,
        onError: () => {
          if (period) void refetch();
        },
      },
    );
  }
  const schedule = trigger.cron ?? '';
  return (
    <Dialog
      open
      title={title}
      onClose={() => {
        if (!busy) onClose();
      }}
      footer={
        <div className="wct-modal-actions" ref={manage}>
          {editing ? (
            <>
              <Button disabled={busy} onClick={saved ? () => toggleEdit(false) : onClose}>
                {t('action.cancel')}
              </Button>
              <Button variant="primary" type="submit" form={form} disabled={blocked}>
                {mode === 'hold' && <Icons.Pause size={14} />}
                {t(mode === 'hold' ? 'screen.detail.pause.now' : saved ? 'screen.detail.pause.save' : 'action.apply')}
              </Button>
            </>
          ) : (
            <>
              <Button disabled={busy} onClick={() => toggleEdit(true)}>
                {t('screen.detail.cron.change')}
              </Button>
              <Button variant="primary" disabled={busy} onClick={() => save(null)}>
                {running ? <Icons.Play size={14} /> : <Icons.Undo2 size={14} />}
                {t(running ? 'screen.detail.pause.resume' : 'screen.detail.pause.clear')}
              </Button>
            </>
          )}
        </div>
      }
    >
      <form
        id={form}
        className="wct-period"
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          if (editing && plan) save(plan);
        }}
      >
        <div className="wct-context">
          <Icons.CalendarClock size={15} aria-hidden="true" />
          <span title={name ?? trigger.id}>{name ?? trigger.id}</span>
          <i />
          <span title={schedule}>{scheduleLabel(schedule, t)}</span>
          <span className="wct-now">{t('screen.detail.pause.current', { time: hm(now) })}</span>
        </div>
        {editing && (
          <div className="wct-preset" role="group" aria-label={t('screen.detail.pause.group')} ref={tabs}>
            {options.map((key, index) => (
              <button
                key={key}
                type="button"
                aria-pressed={mode === key}
                tabIndex={mode === key ? 0 : -1}
                disabled={busy}
                onClick={() => choose(key)}
                onKeyDown={(e) => step(e, index)}
              >
                {mode === key ? (
                  <Icons.Check size={14} aria-hidden="true" />
                ) : key === 'hold' ? (
                  <Icons.Pause size={13} aria-hidden="true" />
                ) : null}
                {t(`screen.detail.pause.${key}`)}
              </button>
            ))}
          </div>
        )}
        {fields && (
          <div className="wct-fields">
            {(['start', 'end'] as const).map((key) => (
              <CronTimeField
                key={key}
                label={t(`screen.detail.pause.${key}`)}
                value={fields[key]}
                min={key === 'start' && saved && running ? localTime(new Date(saved.startAt)) : localTime(now)}
                now={now}
                errorId={field === key ? errorId : undefined}
                onChange={(value) => {
                  setCustom({ ...fields, [key]: value });
                  reset();
                }}
              >
                {key === 'end' && plan && !problem && <Impact plan={plan} />}
              </CronTimeField>
            ))}
          </div>
        )}
        {!fields && plan && !empty && (
          <PeriodSummary plan={plan} now={now} seconds={schedule.trim().split(/\s+/).length > 5} />
        )}
        {!fields && preview.isPending && (
          <div className="wct-summary" role="status">
            {t('common.loading')}
          </div>
        )}
        {(problem || updated) && (
          <div className="wct-warning" id={errorId} role="alert">
            <Icons.TriangleAlert size={15} aria-hidden="true" />
            <span>{problem || t('screen.detail.pause.updated')}</span>
            {preview.isError && <Button onClick={() => void preview.refetch()}>{t('common.retry')}</Button>}
          </div>
        )}
      </form>
    </Dialog>
  );
}
