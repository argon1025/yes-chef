import { displayValue } from '../json';
import type { MessageRequest, SubagentSnapshot, TextPart } from '@yes-chef/core/api';
import { Fragment, lazy, memo, type ReactNode, useState } from 'react';
import { useLanguage, useT } from '../i18n';
import { cx, Icons, RenderGuard, type Tone } from '../ui';
import { SentFiles } from './attachments';
import { shortToolName, toolSummary } from './format';
import { Markdown } from './Markdown';
import { sameRow, type ApprovalState, type EventOf, type Row, type TimelineEvent } from './rows';

const A2uiView = lazy(() => import('../a2ui/A2uiView'));

export type SurfaceAction = (message: MessageRequest) => void;

interface TimelineRowsProps<E extends TimelineEvent> {
  rows: readonly Row<E>[];
  render(event: E): ReactNode;
  onAction?: SurfaceAction;
  locked?: boolean;
  plain?: boolean;
}
const ignore: SurfaceAction = () => {};

// Each screen draws its own events. Reuses common rows and only updates rows added by the stream.
export function TimelineRows<E extends TimelineEvent>({
  rows,
  render,
  onAction = ignore,
  locked = true,
  plain,
}: TimelineRowsProps<E>) {
  if (!rows.length) return null;
  return (
    <ol className="td-tl" data-plain={plain || undefined}>
      {rows.map((row) =>
        row.type === 'event' ? (
          <Fragment key={row.key}>{render(row.event)}</Fragment>
        ) : (
          <RowView key={row.key} row={row} onAction={onAction} locked={locked} />
        ),
      )}
    </ol>
  );
}

type SharedRow = Exclude<Row<TimelineEvent>, { type: 'event' }>;
const RowView = memo(
  function RowView({ row, onAction, locked }: { row: SharedRow; onAction: SurfaceAction; locked: boolean }) {
    switch (row.type) {
      case 'text':
        return <TextRow event={row.event} active={row.live && !locked} onAction={onAction} />;
      case 'approval':
        return <ApprovalRow {...row} />;
      case 'subagent':
        return <SubagentRow agent={row.event.agent} at={row.event.at} />;
      case 'tools':
        return <ToolGroup events={row.events} />;
    }
  },
  (a, b) => sameRow(a.row, b.row) && a.onAction === b.onAction && a.locked === b.locked,
);

function Mark({ children, tone }: { children?: ReactNode; tone?: Tone }) {
  return (
    <span className="td-mark" data-tone={tone} aria-hidden="true">
      {children ?? <i className={cx('td-mark-dot block size-[5px] rounded-full bg-w-fg-4', tone && 'is-tone')} />}
    </span>
  );
}

export function Time({ at }: { at: string }) {
  const language = useLanguage();
  const date = new Date(at);
  return (
    <time
      className="ml-auto shrink-0 pl-2 text-[12px] whitespace-nowrap text-w-fg-3 tabular-nums"
      dateTime={at}
      title={date.toLocaleString(language)}
    >
      {date.toLocaleTimeString(language, { hour: '2-digit', minute: '2-digit' })}
    </time>
  );
}

function Head({ children, at }: { children: ReactNode; at: string }) {
  return (
    <div className="flex h-5 min-w-0 items-center gap-1.5 text-[12.5px] whitespace-nowrap text-w-fg-3">
      {children}
      <Time at={at} />
    </div>
  );
}

interface NoteProps {
  children: ReactNode;
  at: string;
  icon?: ReactNode;
  tone?: Tone;
  error?: string;
  more?: ReactNode;
}
export function Note({ children, at, icon, tone, error, more }: NoteProps) {
  return (
    <li className="td-row td-row-tight">
      <Mark tone={tone}>{icon}</Mark>
      <div className="min-w-0">
        <div className="flex min-h-5 min-w-0 items-center gap-2">
          <span className="td-note-text">{children}</span>
          <Time at={at} />
        </div>
        {error && <p className="mt-0.5 text-w-base wrap-anywhere text-w-red">{error}</p>}
        {more}
      </div>
    </li>
  );
}

export function More({ label, value, mono }: { label: string; value: unknown; mono?: boolean }) {
  return (
    <details className="td-more mt-1">
      <summary className={mono ? 'td-mono-dim' : undefined}>{label}</summary>
      <Raw>{displayValue(value)}</Raw>
    </details>
  );
}

function Raw({ children }: { children: string }) {
  return <pre className="td-raw w-scroll">{children}</pre>;
}

export function ActionNote({ at, children }: { at: string; children: ReactNode }) {
  const t = useT();
  return (
    <Note at={at} icon={<Icons.Check size={12} />}>
      {t('task.human')}: {children}
    </Note>
  );
}

export function AgentEventRow({ event }: { event: TimelineEvent }) {
  const t = useT();
  const { at } = event;
  switch (event.kind) {
    case 'tool':
      return <InputLine event={event} />;
    case 'compact': {
      const { preTokens: pre, postTokens: post } = event;
      const label = post === null ? t('task.compactFrom', { pre }) : t('task.compact', { pre, post });
      return (
        <Note at={at} icon={<Icons.Repeat size={12} />}>
          {label}
        </Note>
      );
    }
    case 'turn-end':
      return (
        <Note at={at} tone="red">
          <span className="text-w-base text-w-red">{t(event.error ?? 'task.turnFailed')}</span>
        </Note>
      );
    default:
      return null;
  }
}

interface CardProps {
  event: { at: string; kind: string };
  title: string;
  icon: ReactNode;
  tone?: Tone;
  extra?: ReactNode;
  children: ReactNode;
}

export function EventCard({ event, icon, title, extra, tone, children }: CardProps) {
  return (
    <li className="td-row td-row-card" data-row={event.kind}>
      <div className={cx('td-card', tone && 'td-card-tone')} data-tone={tone}>
        <span className="td-card-icon" aria-hidden="true">
          {icon}
        </span>
        <div className="min-w-0">
          <Head at={event.at}>
            <span className="font-medium text-w-fg-2">{title}</span>
            {extra}
          </Head>
          {children}
        </div>
      </div>
    </li>
  );
}

export function UserRow({ event, children }: { event: EventOf<'user'>; children?: ReactNode }) {
  const t = useT();
  return (
    <EventCard event={event} icon={<Icons.MessageSquare size={12} />} title={t('task.you')}>
      <p className="mt-1 text-w-md wrap-anywhere whitespace-pre-wrap text-w-fg">{event.display ?? event.text}</p>
      <SentFiles files={event.attachments} />
      {children}
    </EventCard>
  );
}

function TextRow({ event, active, onAction }: { event: EventOf<'text'>; active: boolean; onAction: SurfaceAction }) {
  const t = useT();
  return (
    <li className="td-row" data-row="text">
      <Mark />
      <div className="min-w-0">
        <Head at={event.at}>
          <span className="font-medium text-w-fg-2">{t('nodeType.agent')}</span>
        </Head>
        <div className="mt-1 flex flex-col gap-3">
          {event.parts.map((part, index) => (
            <TextPartView key={index} part={part} active={active} onAction={onAction} />
          ))}
        </div>
      </div>
    </li>
  );
}

function TextPartView({ part, active, onAction }: { part: TextPart; active: boolean; onAction: SurfaceAction }) {
  const t = useT();
  switch (part.type) {
    case 'text':
      return <Markdown text={part.text} />;
    case 'a2ui':
      return (
        <RenderGuard message={t('a2ui.failed')}>
          <A2uiView messages={part.messages} active={active && part.hasAction} onAction={onAction} />
        </RenderGuard>
      );
    case 'a2ui-error':
      return (
        <details className="td-a2ui-error w-fit max-w-full rounded-w border border-w-line px-2.5 py-1">
          <summary className="td-fold">
            <Icons.TriangleAlert size={12} className="shrink-0 text-w-orange" />
            <span>{t('a2ui.failed')}</span>
          </summary>
          <p className="mt-0.5 text-w-base wrap-anywhere text-w-red">{part.error}</p>
          <Raw>{part.raw}</Raw>
        </details>
      );
  }
}

export function InputLine({ event }: { event: EventOf<'prompt' | 'tool'> }) {
  const t = useT();
  const prompt = event.kind === 'prompt';
  const Icon = prompt ? Icons.ArrowRight : event.startsSubagent ? Icons.GitFork : Icons.SquareTerminal;
  const summary = toolSummary(prompt ? event.text : event.input);
  const title = prompt ? undefined : `${event.name} ${summary}`.trim();
  const label = prompt ? t('task.prompt') : event.startsSubagent ? t('task.subagentStart') : shortToolName(event.name);
  return (
    <li className="td-row td-row-tight" data-row={event.kind}>
      <Mark>
        <Icon size={12} />
      </Mark>
      <details className="td-disclosure min-w-0">
        <summary className="td-fold" title={title}>
          {prompt && <Icons.ChevronRight size={12} className="w-fold-chevron" />}
          <span className={prompt ? 'td-note-text' : 'td-tool-name'}>{label}</span>
          <span className="td-mono-dim truncate">{summary}</span>
          <Time at={event.at} />
        </summary>
        <Raw>{prompt ? event.text : displayValue(event.input)}</Raw>
      </details>
    </li>
  );
}
const TAIL = 2;

function ToolGroup({ events }: { events: EventOf<'tool'>[] }) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const shown = open ? events : events.slice(-TAIL);
  return (
    <>
      <li className="td-row td-row-tight" data-row="tools">
        <Mark>
          <Icons.SquareTerminal size={12} />
        </Mark>
        <div className="min-w-0">
          <button type="button" className="td-fold" aria-expanded={open} onClick={() => setOpen((value) => !value)}>
            <Icons.ChevronRight size={12} className={cx('w-fold-chevron', open && 'rotate-90')} />
            <span className="td-note-text">{t('task.toolGroup', { count: events.length })}</span>
            <span className="td-mono-dim truncate">
              {open ? t('task.collapse') : t('task.toolGroupMore', { count: events.length - TAIL })}
            </span>
            <Time at={events.at(-1)!.at} />
          </button>
        </div>
      </li>
      {shown.map((event) => (
        <InputLine key={event.seq} event={event} />
      ))}
    </>
  );
}

const SUBAGENT_TONE: Record<SubagentSnapshot['status'], Tone> = {
  running: 'blue',
  done: 'green',
  failed: 'red',
  stopped: 'grey',
};

function SubagentRow({ agent, at }: { agent: SubagentSnapshot; at: string }) {
  const t = useT();
  const language = useLanguage();
  const about = [agent.kind, agent.model].filter(Boolean).join(' · ');
  const stats = [
    agent.toolUses === null ? null : t('task.subagent.tools', { count: agent.toolUses }),
    agent.tokens === null ? null : t('task.subagent.tokens', { count: agent.tokens.toLocaleString(language) }),
    agent.durationMs === null ? null : t('task.subagent.seconds', { count: Math.round(agent.durationMs / 1000) }),
  ].filter(Boolean);
  const tone = SUBAGENT_TONE[agent.status];
  return (
    <li className="td-row td-row-tight" data-row="subagent">
      <Mark tone={tone}>
        <Icons.GitFork size={12} />
      </Mark>
      <div className={cx('flex min-h-5 min-w-0 items-center gap-2', agent.parentId && 'pl-3.5')}>
        <span className="td-tool-name">{agent.title}</span>
        {about ? <span className="td-mono-dim truncate">{about}</span> : null}
        <span className="shrink-0 text-[12px] font-medium text-(--tone)" data-tone={tone}>
          {t(`task.subagent.${agent.status}`)}
        </span>
        {stats.length > 0 ? <span className="truncate text-w-fg-3">{stats.join(' · ')}</span> : null}
        <Time at={at} />
      </div>
    </li>
  );
}

const APPROVAL_TONE: Record<ApprovalState, Tone> = {
  pending: 'amber',
  allowed: 'green',
  denied: 'red',
  closed: 'grey',
};

function ApprovalRow({ event, state, answers }: Extract<SharedRow, { type: 'approval' }>) {
  const t = useT();
  if (event.questions)
    return (
      <EventCard
        event={event}
        title={t('task.question')}
        icon={<Icons.MessageCircleQuestionMark size={12} />}
        tone={state === 'denied' ? 'grey' : APPROVAL_TONE[state]}
      >
        {event.questions.map((q, i) => (
          <div key={i} className="mt-1 wrap-anywhere">
            <p>{q.question}</p>
            {answers && (
              <p className="font-medium whitespace-pre-wrap">{q.isSecret ? '••••••' : answers[i]?.join(', ')}</p>
            )}
          </div>
        ))}
        <p className="mt-1.5 text-[12.5px] font-medium text-(--tone)">{t(`task.question.${state}`)}</p>
      </EventCard>
    );
  const extra = <span className="td-tool-name">{event.tool}</span>;
  return (
    <EventCard
      event={event}
      title={t('task.approval')}
      icon={<Icons.TriangleAlert size={12} />}
      tone={APPROVAL_TONE[state]}
      extra={extra}
    >
      <More label={toolSummary(event.input)} value={event.input} mono />
      <p className="mt-1.5 text-[12.5px] font-medium text-(--tone)">{t(`task.approval.${state}`)}</p>
    </EventCard>
  );
}
