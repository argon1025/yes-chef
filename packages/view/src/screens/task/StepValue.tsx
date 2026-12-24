import type { JsonSchema, JsonValue, RunRecord, StoredFile } from '@yes-chef/core/api';
import { memo, type ReactNode } from 'react';
import { joinPointer } from '@yes-chef/workflow';
import { displayValue, inputTitle, isRecord, propertyNames, propertySchema } from '../../json';
import { useCatalog } from '../../plugins/catalog';
import { PluginIcon } from '../../plugins/PluginIcon';
import { SentFiles, type EventOf } from '../../conversation';
import { Markdown } from '../../conversation/Markdown';
import { StepCard, StepField, StepFields, type StepCardProps } from './StepCard';
import type { StepInputEvent } from './steps';
import { useT } from '../../i18n';
import { Icons } from '../../ui';
import { Attachments, withoutFiles } from './results/Attachments';

interface ValueProps {
  value: JsonValue;
  schema?: JsonSchema;
  markdown?: boolean;
  output?: { task: string; record: RunRecord };
}

interface StepValueProps extends Pick<StepCardProps, 'kind' | 'title' | 'icon' | 'note'>, Partial<ValueProps> {
  copy?: JsonValue;
  files?: StoredFile[];
  children?: ReactNode;
}

export const StepValue = memo(function StepValue({
  value,
  schema,
  markdown,
  output,
  copy = value,
  files,
  children,
  ...card
}: StepValueProps) {
  return (
    <StepCard {...card} copy={copy}>
      {children}
      {value !== undefined && <Value value={value} schema={schema} markdown={markdown} output={output} />}
      <SentFiles files={files} />
    </StepCard>
  );
});

function Values({
  value,
  schema,
  output,
}: Pick<ValueProps, 'schema' | 'output'> & { value: Record<string, JsonValue> }) {
  const files = output?.record.files;
  const clean = files?.length ? withoutFiles(value, files) : value;
  const byField = files && Map.groupBy(files, (file) => file.pointer.split('/', 2).join('/'));
  const keys = new Set([...propertyNames(schema).filter((key) => Object.hasOwn(value, key)), ...Object.keys(value)]);
  return (
    <StepFields>
      {Array.from(keys, (key) => {
        const attachments = byField?.get(joinPointer('', key));
        const item = isRecord(clean) && Object.hasOwn(clean, key) ? clean[key] : undefined;
        const sub = propertySchema(schema, key);
        const label = inputTitle(schema, key);
        return (
          <StepField key={key} label={label} name={key}>
            {output && !!attachments?.length && <Attachments {...output} files={attachments} />}
            {item === undefined ? null : typeof item === 'string' ? (
              item || '""'
            ) : isRecord(item) && sub?.properties && Object.keys(item).length ? (
              <Values value={item} schema={sub} />
            ) : (
              <code>{displayValue(item)}</code>
            )}
          </StepField>
        );
      })}
    </StepFields>
  );
}

export function Value({ value, schema, markdown, output }: ValueProps) {
  const t = useT();
  if (typeof value === 'string') {
    if (!value.trim()) return <span className="text-w-fg-3">{t('task.emptyText')}</span>;
    return markdown ? <Markdown text={value} /> : <p className="whitespace-pre-wrap">{value}</p>;
  }
  if (!value || typeof value !== 'object' || !Object.keys(value).length) return <code>{displayValue(value)}</code>;
  if (Array.isArray(value)) {
    const itemSchema = isRecord(schema?.items) ? schema.items : schema;
    return (
      <ol className="td-value-list w-scroll">
        {value.map((item, index) => (
          <li key={index}>
            {isRecord(item) && Object.keys(item).length ? (
              <Values value={item} schema={itemSchema} />
            ) : (
              <code>{displayValue(item) || '""'}</code>
            )}
          </li>
        ))}
      </ol>
    );
  }
  return <Values value={value} schema={schema} output={output} />;
}

interface ResultProps {
  task: string;
  record: RunRecord;
  origin?: string;
  schema?: JsonSchema;
  outcome?: 'done' | 'failed';
}

export function Result({ task, record, outcome, origin, schema }: ResultProps) {
  const t = useT();
  const { result: raw, files } = record;
  const count = files?.length;
  // A named file belongs in the same row as its field. Unnamed outputs use the standalone gallery.
  const inline = files?.length && isRecord(raw) && files.every((file) => file.pointer.startsWith('/'));
  const value = !inline && files?.length && raw !== undefined ? withoutFiles(raw, files) : raw;
  const title = outcome
    ? t('task.finalResult')
    : record.type === 'compose'
      ? t('compose.result')
      : record.type === 'plugin'
        ? t('task.pluginOutput')
        : t('task.output');
  const icon = outcome ? Icons.FlagTriangleRight : record.type === 'compose' ? Icons.Send : undefined;
  const outcomeLabel = outcome && t(outcome === 'failed' ? 'outcome.failed' : 'outcome.done');
  const meta = [origin, raw !== undefined && outcomeLabel, count ? t('task.fileCount', { count }) : null]
    .filter(Boolean)
    .join(' · ');
  return (
    <StepValue
      title={title}
      icon={icon}
      kind={outcome === 'failed' ? 'failed' : 'output'}
      note={meta}
      copy={raw}
      value={value}
      schema={schema}
      markdown={record.type !== 'compose'}
      output={inline ? { task, record } : undefined}
    >
      {raw === undefined && outcomeLabel}
      {count && !inline ? <Attachments task={task} record={record} /> : null}
    </StepValue>
  );
}

export function StepGuide({ kind, question }: { kind: 'compose' | 'review'; question: string }) {
  const t = useT();
  return (
    <StepValue kind="input" title={t(`${kind}.guide`)} copy={question}>
      <Markdown text={question} preview />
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
      return <StepValue kind="input" title={t('task.followUp')} value={event.text} files={event.attachments} />;
    case 'plugin-start':
      return <PluginInput event={event} />;
    case 'review':
    case 'compose':
      return <StepGuide kind={event.kind} question={event.question} />;
  }
}

function PluginInput({ event }: { event: EventOf<'plugin-start'> }) {
  const t = useT();
  const { plugins } = useCatalog();
  const found = plugins.node(event.use);
  const name = found?.node.title || event.use;
  const profile = event.profile === undefined ? null : plugins.profileName(event.profile);
  const action = t('task.pluginStart', { name });
  const account = profile ? ' · ' + t('task.pluginProfile', { name: profile }) : '';
  return (
    <StepValue
      kind="input"
      title={t('task.pluginInput')}
      icon={Icons.SlidersHorizontal}
      value={event.input}
      note={
        <>
          <PluginIcon {...plugins.icon(event.use)} size={14} />
          <span className="truncate" title={action + account}>
            {action}
            {account && <span className="text-w-fg-3">{account}</span>}
          </span>
        </>
      }
    />
  );
}
