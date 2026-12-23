import { displayValue } from '../json';
import type { SubagentSnapshot } from '@yes-chef/core/api';
import { Fragment, memo, type ReactNode, useState } from 'react';
import { useLanguage, useT } from '../i18n';
import { CopyButton, cx, Icons, type Tone } from '../ui';
import { SentFiles } from './attachments';
import { shortToolName, toolPurpose, toolSummary } from './format';
import { Markdown } from './Markdown';
import { QuestionCard } from './QuestionCard';
import { choiceList, choiceReply } from './choices';
import { sameRow, type ApprovalState, type EventOf, type Row, type TimelineEvent } from './rows';

export type Reply = (text: string) => void;

// A successful POST may reach the screen before the stream records the answer.
export function useChoiceReply(
  question: number | undefined,
  send: (text: string, onError: () => void) => void,
): Reply | undefined {
  const [answered, setAnswered] = useState<number>();
  if (question === undefined || answered === question) return;
  return (text) => {
    setAnswered(question);
    send(text, () => setAnswered(undefined));
  };
}

interface TimelineRowsProps<E extends TimelineEvent> {
  rows: readonly Row<E>[];
  render(event: E): ReactNode;
  onReply?: Reply;
  plain?: boolean;
}

export function Timeline({ children, plain }: { children: ReactNode; plain?: boolean }) {
  return (
    <ol className="td-tl" data-plain={plain || undefined}>
      {children}
    </ol>
  );
}

// Each screen draws its own events. Reuses common rows and only updates rows added by the stream.
export function TimelineRows<E extends TimelineEvent>({ rows, render, onReply, plain }: TimelineRowsProps<E>) {
  if (!rows.length) return null;
  return (
    <Timeline plain={plain}>
      {rows.map((row) =>
        row.type === 'event' ? (
          <Fragment key={row.key}>{render(row.event)}</Fragment>
        ) : (
          <RowView key={row.key} row={row} onReply={row.type === 'text' && row.question ? onReply : undefined} />
        ),
      )}
    </Timeline>
  );
}

type SharedRow = Exclude<Row<TimelineEvent>, { type: 'event' }>;
const RowView = memo(
  function RowView({ row, onReply }: { row: SharedRow; onReply?: Reply }) {
    switch (row.type) {
      case 'text':
        return <TextRow event={row.event} question={row.question} onReply={onReply} />;
      case 'approval':
        return <ApprovalRow {...row} />;
      case 'subagent':
        return <SubagentRow agent={row.event.agent} at={row.event.at} />;
      case 'tools':
        return <ToolGroup events={row.events} />;
    }
  },
  (a, b) => sameRow(a.row, b.row) && a.onReply === b.onReply,
);

function Mark({ children, tone }: { children?: ReactNode; tone?: Tone }) {
  return (
    <span className="td-mark" data-tone={tone} aria-hidden="true">
      {children ?? <i className={cx('td-mark-dot block size-[5px] rounded-full bg-w-fg-4', tone && 'is-tone')} />}
    </span>
  );
}

function Time({ at }: { at: string }) {
  const language = useLanguage();
  const date = new Date(at);
  return (
    <time
      className="td-time shrink-0 whitespace-nowrap tabular-nums"
      dateTime={at}
      title={date.toLocaleString(language)}
    >
      {date.toLocaleTimeString(language, { hour: '2-digit', minute: '2-digit' })}
    </time>
  );
}

function Head({ children, at }: { children: ReactNode; at: string }) {
  return (
    <div className="td-byline flex h-5 min-w-0 items-center gap-1.5 text-[12.5px] whitespace-nowrap text-w-fg-3">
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
      <p className="mt-1 text-w-md wrap-anywhere whitespace-pre-wrap text-w-fg">{event.text}</p>
      <SentFiles files={event.attachments} />
      {children}
    </EventCard>
  );
}

function TextRow({ event, onReply, question }: { event: EventOf<'text'>; onReply?: Reply; question?: boolean }) {
  const t = useT();
  const choices = event.text.includes('\n') ? choiceList(event.text) : undefined;
  const count = choices?.questions.reduce((sum, q) => sum + q.options.length, 0) ?? 0;
  return (
    <li className="td-row" data-row="text">
      <Mark>
        <Icons.Bot size={16} className="text-w-fg-2" />
      </Mark>
      <div className="min-w-0">
        <div className="flex h-5 items-center gap-2">
          <Head at={event.at}>
            <span className="font-medium text-w-fg-2">{t('nodeType.agent')}</span>
          </Head>
          <CopyButton className="td-copy" text={event.text} label={t('task.copyReply')} />
        </div>
        <div className="mt-1 flex flex-col gap-3">
          {choices && (question || count > 6) ? (
            <>
              {choices.before && <Markdown text={choices.before} />}
              {question ? (
                <QuestionCard
                  questions={choices.questions}
                  pending={!onReply}
                  error={null}
                  submit={(answers) => onReply?.(choiceReply(choices.questions, answers))}
                />
              ) : (
                <details>
                  <summary className="td-fold">
                    <Icons.ChevronRight size={12} className="w-fold-chevron" />
                    <span className="truncate text-w-fg-2">{choices.questions[0]!.question}</span>
                    <span className="shrink-0">{t('task.question.options', { count })}</span>
                  </summary>
                  <Markdown text={choices.source} />
                </details>
              )}
              {choices.after && <Markdown text={choices.after} />}
            </>
          ) : (
            <Markdown text={event.text} />
          )}
        </div>
      </div>
    </li>
  );
}

export function InputLine({ event, nested }: { event: EventOf<'prompt' | 'tool'>; nested?: boolean }) {
  const t = useT();
  const prompt = event.kind === 'prompt';
  const Icon = prompt ? Icons.ArrowRight : event.startsSubagent ? Icons.GitFork : Icons.SquareTerminal;
  const purpose = prompt ? undefined : toolPurpose(t, event.name, event.input);
  const summary = purpose ?? toolSummary(prompt ? event.text : event.input);
  const preview = purpose || prompt || nested || (summary.length <= 64 && !summary.includes('/')) ? summary : '';
  const label = prompt ? t('task.prompt') : event.startsSubagent ? t('task.subagentStart') : shortToolName(event.name);
  return (
    <li className="td-row td-row-tight" data-row={event.kind}>
      <Mark>
        <Icon size={12} />
      </Mark>
      <details className="td-disclosure min-w-0">
        <summary className="td-fold">
          <Icons.ChevronRight size={12} className="w-fold-chevron" />
          <span className={prompt ? 'td-note-text' : 'td-tool-name'}>{label}</span>
          <Time at={event.at} />
          {preview && <span className={cx('truncate', purpose ? 'text-[12px]' : 'td-mono-dim')}>{preview}</span>}
        </summary>
        <Raw>{prompt ? event.text : displayValue(event.input)}</Raw>
      </details>
    </li>
  );
}
interface ActivityProps {
  kind: 'tools' | 'status';
  at: string;
  label: string;
  detail?: ReactNode;
  summary?: string;
  children(): ReactNode;
}

export function ActivityGroup({ kind, at, label, detail, summary, children }: ActivityProps) {
  const [open, setOpen] = useState(false);
  const Icon = kind === 'tools' ? Icons.SquareTerminal : Icons.Activity;
  return (
    <li className="td-row td-row-tight" data-row={kind}>
      <Mark>
        <Icon size={12} />
      </Mark>
      <details className="td-disclosure min-w-0" onToggle={(event) => setOpen(event.currentTarget.open)}>
        <summary className="td-fold">
          <Icons.ChevronRight size={12} className="w-fold-chevron" />
          <span className="td-note-text shrink-0">{label}</span>
          {detail}
          <Time at={at} />
          {summary && <span className="truncate text-[12px] text-w-fg-3">{summary}</span>}
        </summary>
        {open && <ol className="td-tool-list">{children()}</ol>}
      </details>
    </li>
  );
}

function ToolGroup({ events }: { events: EventOf<'tool' | 'text'>[] }) {
  const t = useT();
  const tools = events.filter((event) => event.kind === 'tool');
  const names = Array.from(new Set(tools.map(({ name, input }) => toolPurpose(t, name, input) ?? shortToolName(name))));
  const progress = events.findLast((event) => event.kind === 'text')?.text;
  const summary = progress ?? names.slice(0, 3).join(' · ');
  return (
    <ActivityGroup
      kind="tools"
      at={events.at(-1)!.at}
      label={t('task.toolGroup', { count: tools.length })}
      summary={summary}
    >
      {() =>
        events.map((event) =>
          event.kind === 'tool' ? (
            <InputLine key={event.seq} event={event} nested />
          ) : (
            <TextRow key={event.seq} event={event} />
          ),
        )
      }
    </ActivityGroup>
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
