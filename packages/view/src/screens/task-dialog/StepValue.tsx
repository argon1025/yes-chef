import { displayValue } from '../../json';
import type { JsonValue } from '@yes-chef/core/api';
import { memo, type ReactNode } from 'react';
import { useCatalog } from '../../plugins/catalog';
import { PluginIcon } from '../../plugins/PluginIcon';
import { type EventOf, toolSummary } from '../../conversation';
import { CodeCard } from '../../conversation/CodeCard';
import { Markdown } from '../../conversation/Markdown';
import type { StepInputEvent } from './steps';
import { useT } from '../../i18n';
import { CopyButton, Icons } from '../../ui';

interface StepValueProps {
  kind: 'input' | 'output' | 'failed';
  value: JsonValue;
  /** Displays prompts and run results in Markdown format. Directly entered strings remain unchanged. */
  markdown?: boolean;
  label?: string;
  note?: ReactNode;
  compact?: boolean;
}

/**
 * Long inputs are truncated. Outputs are presented for easy reading. Maintains collapsed state if the same value
 * is received again.
 */
export const StepValue = memo(function StepValue({ kind, value, label, markdown, note, compact }: StepValueProps) {
  const t = useT();
  const Icon = kind === 'input' ? Icons.LogIn : Icons.LogOut;
  const title = label ?? t(kind === 'input' ? 'task.input' : 'task.output');
  const text = displayValue(value);
  const isText = typeof value === 'string';
  return (
    <div className="td-io" data-kind={kind}>
      <details open={!compact}>
        <summary className={isText ? 'pr-11' : 'pr-3'}>
          <Icon size={15} className="shrink-0" />
          <strong className="shrink-0 text-[13px] font-semibold">{title}</strong>
          {note ? (
            <span className="flex min-w-0 items-center gap-1.5 text-[12px] wrap-anywhere text-w-fg-3">{note}</span>
          ) : null}
          <Icons.ChevronRight size={14} className="w-fold-chevron ml-auto" />
        </summary>
        <div className="min-w-0 px-3.5 pt-px pb-3.5 wrap-anywhere">
          {!isText ? (
            <CodeCard code={text} info="json" meta={null} />
          ) : !text.trim() ? (
            <span className="text-w-fg-3">{t('task.emptyText')}</span>
          ) : markdown ? (
            <Markdown text={text} />
          ) : (
            <p className="text-w-md wrap-anywhere whitespace-pre-wrap">{text}</p>
          )}
        </div>
      </details>
      {isText ? (
        <CopyButton className="absolute top-1.5 right-[7px]" text={text} label={t('task.copyValue', { name: title })} />
      ) : null}
    </div>
  );
});

export function StepInput({ event, taskInput }: { event: StepInputEvent; taskInput: JsonValue }) {
  const t = useT();
  switch (event.kind) {
    case 'prompt': {
      // Only shows input for tasks present in the original text. Does not infer past run inputs based on current
      // workflow settings.
      const preview =
        typeof taskInput === 'string' && taskInput.trim() && event.text.includes(taskInput)
          ? toolSummary(taskInput)
          : null;
      return (
        <StepValue
          kind="input"
          markdown
          note={
            <>
              <span>{t('task.prompt')}</span>
              {preview && event.text !== taskInput ? (
                <span className="td-input-preview max-w-[64%] truncate text-w-fg-2">{preview}</span>
              ) : null}
            </>
          }
          compact={event.text.includes('\n') || event.text.length > 140}
          value={event.text}
        />
      );
    }
    case 'user':
      return <StepValue kind="input" note={t('task.followUp')} value={event.display ?? event.text} />;
    case 'plugin-start':
      return <PluginInput event={event} />;
    case 'user-input':
      return <StepValue kind="input" label={t('input.question')} value={event.question} />;
    case 'switch':
      return <StepValue kind="input" note={t('nodeType.switch')} value={event.left} />;
    case 'condition': {
      const expression = [
        event.left === undefined ? t('task.missingField') : JSON.stringify(event.left),
        t(`condition.${event.op}`),
        event.right === undefined ? null : JSON.stringify(event.right),
      ]
        .filter(Boolean)
        .join(' ');
      return <StepValue kind="input" note={t('nodeType.condition')} value={expression} />;
    }
  }
}

/**
 * Plugin node execution: Displays the plugin's icon and node name, along with passed inputs. If the plugin is not
 * found, it outputs the value pointed to by the node (`{plugin ID}/{node name}`). The selected plugin profile shows
 * only the saved name. If not found, it displays the ID.
 */
function PluginInput({ event }: { event: EventOf<'plugin-start'> }) {
  const t = useT();
  const { plugins } = useCatalog();
  const found = plugins.node(event.use);
  const name = found?.node.title || event.use;
  const profile = event.profile === undefined ? null : plugins.profileName(event.profile);
  return (
    <StepValue
      kind="input"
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
