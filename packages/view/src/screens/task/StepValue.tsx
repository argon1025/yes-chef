import type { JsonValue, RunRecord, StoredFile } from '@yes-chef/core/api';
import { memo, type ReactNode } from 'react';
import { displayValue } from '../../json';
import { useCatalog } from '../../plugins/catalog';
import { PluginIcon } from '../../plugins/PluginIcon';
import { SentFiles, type EventOf } from '../../conversation';
import { CodeCard } from '../../conversation/CodeCard';
import { Markdown } from '../../conversation/Markdown';
import type { StepInputEvent } from './steps';
import { useT } from '../../i18n';
import { CopyButton, Icons } from '../../ui';
import { Attachments, withoutFiles } from './results/Attachments';

interface StepValueProps {
  kind: 'input' | 'output' | 'failed';
  title: string;
  icon?: typeof Icons.FileText;
  value?: JsonValue;
  copy?: JsonValue;
  markdown?: boolean;
  note?: ReactNode;
  files?: StoredFile[];
  children?: ReactNode;
}

/** The heading, copy action and body always refer to the same side of the node. */
export const StepValue = memo(function StepValue({
  kind,
  title,
  icon: Icon = kind === 'input' ? Icons.MessageSquareText : kind === 'failed' ? Icons.TriangleAlert : Icons.FileCheck2,
  value,
  copy = value,
  markdown,
  note,
  files,
  children,
}: StepValueProps) {
  const t = useT();
  return (
    <div className="td-io" data-kind={kind}>
      <details open>
        <summary className={copy !== undefined ? 'pr-11' : 'pr-3.5'}>
          <Icon size={16} />
          <strong>{title}</strong>
          {note && <span className="td-io-note">{note}</span>}
          <Icons.ChevronRight size={15} className="w-fold-chevron ml-auto" />
        </summary>
        <div className="td-io-content">
          {children}
          {value !== undefined && <Value value={value} markdown={markdown} />}
          <SentFiles files={files} />
        </div>
      </details>
      {copy !== undefined && (
        <CopyButton
          className="absolute top-2 right-2"
          text={displayValue(copy)}
          label={t('task.copyValue', { name: title })}
        />
      )}
    </div>
  );
});

function Value({ value, markdown, raw = value }: { value: JsonValue; markdown?: boolean; raw?: JsonValue }) {
  const t = useT();
  if (typeof value === 'string') {
    if (!value.trim()) return <span className="text-w-fg-3">{t('task.emptyText')}</span>;
    return markdown ? <Markdown text={value} /> : <p className="whitespace-pre-wrap">{value}</p>;
  }
  if (!value || typeof value !== 'object') return <code>{displayValue(value)}</code>;
  const code = <CodeCard code={displayValue(raw)} info="json" meta={null} />;
  if (Array.isArray(value) || !Object.keys(value).length) return code;
  return (
    <>
      <dl className="td-fields">
        {Object.entries(value).map(([key, item]) => (
          <div key={key}>
            <dt>{key}</dt>
            <dd>{typeof item === 'string' ? item || '""' : <code>{displayValue(item)}</code>}</dd>
          </div>
        ))}
      </dl>
      <details className="td-raw-value">
        <summary>
          <Icons.Braces size={14} />
          {t('task.viewJson')}
          <Icons.ChevronRight className="w-fold-chevron" size={14} />
        </summary>
        {code}
      </details>
    </>
  );
}

interface ResultProps {
  task: string;
  record: RunRecord;
  origin?: string;
  outcome?: 'done' | 'failed';
}

export function Result({ task, record, outcome, origin }: ResultProps) {
  const t = useT();
  const { result: raw, files } = record;
  const count = files?.length;
  const value = files?.length && raw !== undefined ? withoutFiles(raw, files) : raw;
  const title = outcome
    ? t('task.finalResult')
    : record.type === 'compose'
      ? t('compose.result')
      : record.type === 'plugin'
        ? t('task.pluginOutput')
        : t('task.output');
  const icon = outcome ? Icons.FlagTriangleRight : record.type === 'compose' ? Icons.Reply : undefined;
  const outcomeLabel = outcome && t(outcome === 'failed' ? 'outcome.failed' : 'outcome.done');
  const meta = [origin, raw !== undefined && outcomeLabel, count ? t('task.fileCount', { count }) : null]
    .filter(Boolean)
    .join(' · ');
  return (
    <StepValue title={title} icon={icon} kind={outcome === 'failed' ? 'failed' : 'output'} note={meta} copy={raw}>
      {raw === undefined && outcomeLabel}
      {count ? <Attachments task={task} record={record} /> : null}
      {value !== undefined && <Value value={value} raw={raw} markdown={record.type !== 'compose'} />}
    </StepValue>
  );
}

export function StepInput({
  event,
  files,
}: {
  event: Exclude<StepInputEvent, { kind: 'switch' }>;
  files?: StoredFile[];
}) {
  const t = useT();
  switch (event.kind) {
    case 'prompt':
      return <StepValue kind="input" title={t('task.prompt')} value={event.text} markdown files={files} />;
    case 'user':
      return (
        <StepValue
          kind="input"
          title={t('task.followUp')}
          value={event.display ?? event.text}
          files={event.attachments}
        />
      );
    case 'plugin-start':
      return <PluginInput event={event} />;
    case 'review':
      return <StepValue kind="input" title={t('review.guide')} value={event.question} />;
    case 'compose':
      return <StepValue kind="input" title={t('compose.guide')} value={event.question} />;
  }
}

function PluginInput({ event }: { event: EventOf<'plugin-start'> }) {
  const t = useT();
  const { plugins } = useCatalog();
  const found = plugins.node(event.use);
  const name = found?.node.title || event.use;
  const profile = event.profile === undefined ? null : plugins.profileName(event.profile);
  return (
    <StepValue
      kind="input"
      title={t('task.pluginInput')}
      icon={Icons.SlidersHorizontal}
      value={event.input}
      note={
        <>
          <PluginIcon {...plugins.icon(event.use)} size={14} />
          <span>{t('task.pluginStart', { name })}</span>
          {profile ? <span className="text-w-fg-3"> · {t('task.pluginProfile', { name: profile })}</span> : null}
        </>
      }
    />
  );
}
