import type { AgentInfo, ChatWorkflowRef, ChatMessageRequest } from '@yes-chef/core/api';
import { useState, useRef, useImperativeHandle, type Ref, type ReactNode } from 'react';
import { TargetChips, type Targets } from './Targets';
import { errorText, useT } from '../../i18n';
import { WorkflowIcon } from '../../workflow/WorkflowIcon';
import { Menu, type MenuItem, Icons } from '../../ui';
import { Composer } from '../../conversation';
import { Options, agentStatus, isUsable, agentOption, type AgentOption } from '../../forms';
import { workflowTitle } from '../../workflow';

type Selection = Record<AgentOption, string>;
interface ChatComposerProps {
  initial?: { text: string; workflow: string };
  questionPending?: boolean;
  workflows: Targets;
  renderPreview(text: string): ReactNode;
  suggest?: Ref<(example: string) => void>;
  agentField: ReactNode;
  agent?: AgentInfo;
  selection: Selection;
  fixedModel?: boolean;
  permissionLocked?: boolean;
  onChange(patch: Partial<Selection>): void;
  optionHint?: string;
  onSend(message: ChatMessageRequest & { files: readonly File[] }, onSent: () => void): void;
  sending: boolean;
  error: unknown;
  unavailableMessage?: string;
  end?: ReactNode;
}

export function ChatComposer({
  initial,
  questionPending,
  workflows,
  suggest,
  agentField,
  agent,
  selection,
  fixedModel,
  permissionLocked,
  onChange,
  optionHint,
  unavailableMessage,
  onSend,
  ...status
}: ChatComposerProps) {
  const t = useT();
  const [draft, setDraft] = useState(initial?.text ?? '');
  const [files, setFiles] = useState<File[]>([]);
  const input = useRef<HTMLTextAreaElement>(null);
  useImperativeHandle(
    suggest,
    () => (example) => {
      setDraft((current) => (current ? current + '\n' + example : example));
      input.current?.focus();
    },
    [],
  );
  const [targets, setTargets] = useState<ChatWorkflowRef[]>(() =>
    initial ? [{ id: initial.workflow, name: initial.workflow }] : [],
  );

  // Keep the draft and workflow references while the card replaces the input.
  if (questionPending) {
    return (
      <div className="flex items-center justify-end gap-2">
        {status.error ? (
          <p role="alert" className="w-inline-error">
            {errorText(t, status.error)}
          </p>
        ) : null}
        {status.end}
      </div>
    );
  }

  function submit(text: string, files: readonly File[], clear: () => void) {
    const ids = targets.map(({ id }) => id);
    onSend(ids.length ? { text, files, workflows: ids } : { text, files }, () => {
      clear();
      setTargets([]);
    });
  }

  const items: MenuItem[] = Array.from(workflows.items?.values() ?? [])
    .filter(({ id }) => !targets.some((item) => item.id === id))
    .map((item) => {
      const { id, icon } = item;
      const label = workflowTitle(item);
      return {
        id,
        label,
        icon: <WorkflowIcon icon={icon} size={15} plain />,
        onSelect: () => setTargets([...targets, { id, name: label }]),
      };
    });
  if (!workflows.items)
    items.push({
      label: t(workflows.isPending ? 'common.loading' : 'screen.chat.noWorkflows'),
      disabled: true,
      onSelect: () => {},
    });
  const option = (key: AgentOption) => {
    if (!agent && !fixedModel) return null;
    const { label, ...options } = agentOption(t, agent, key, selection.model);
    if (key === 'permission') {
      const mode = agent?.permissionModes.find((item) => item.default);
      if (mode) options.placeholder = `${mode.label} · ${options.placeholder}`;
    }
    const value = selection[key];
    if (key === 'effort' && !options.options.length && !value) return null;
    return (
      <OptionSelect
        disabled={
          status.sending ||
          !agent ||
          (key === 'permission' && permissionLocked) ||
          (key === 'model' && (fixedModel || !isUsable(agent)))
        }
        label={label}
        hint={key === 'permission' ? undefined : optionHint}
        value={value}
        onChange={(next) => onChange({ [key]: next })}
      >
        <Options {...options} value={value} />
      </OptionSelect>
    );
  };
  const tools = (
    <>
      {!unavailableMessage && items.length > 0 && (
        <Menu
          label={t('screen.chat.addWorkflow')}
          labelIcon={<Icons.Plus size={14} />}
          variant="quiet"
          side="above"
          items={items}
        />
      )}
      {agentField}
      {option('model')}
      {option('effort')}
      {option('permission')}
    </>
  );
  const top = (!unavailableMessage || initial) && targets.length > 0 && (
    <TargetChips
      items={workflows.items}
      targets={targets}
      onRemove={(id) => setTargets(targets.filter((item) => item.id !== id))}
    />
  );
  return (
    <Composer
      {...status}
      inputRef={input}
      draft={unavailableMessage && !initial ? '' : draft}
      onDraft={setDraft}
      files={files}
      onFiles={setFiles}
      onSend={submit}
      top={top}
      tools={tools}
      disabled={!!unavailableMessage}
      sendDisabled={!selection.model}
      placeholder={unavailableMessage ?? t('screen.chat.placeholder')}
    />
  );
}

interface SelectProps {
  label: string;
  hint?: string;
  value: string;
  onChange(value: string): void;
  disabled?: boolean;
  children: ReactNode;
}
function OptionSelect({ label, hint, value, onChange, disabled, children }: SelectProps) {
  return (
    <span className="relative inline-flex min-w-0">
      <select
        aria-label={label}
        title={hint ?? label}
        className="w-input ch-select"
        value={value}
        disabled={disabled}
        onChange={(event) => onChange(event.target.value)}
      >
        {children}
      </select>
      <Icons.ChevronDown size={12} className="w-select-chevron right-[7px]" />
    </span>
  );
}

export function AgentSelect({
  agents,
  value,
  onChange,
}: {
  agents: readonly AgentInfo[];
  value: string;
  onChange(agent: AgentInfo): void;
}) {
  const t = useT();
  return (
    <OptionSelect
      label={t('nodeType.agent')}
      value={value}
      disabled={!agents.some(isUsable)}
      onChange={(id) => {
        const next = agents.find((agent) => agent.id === id);
        if (next) onChange(next);
      }}
    >
      {value === '' ? (
        <option value="" disabled>
          {t('nodeType.agent')}
        </option>
      ) : null}
      {agents.map((agent) => (
        <option key={agent.id} value={agent.id} disabled={!isUsable(agent)} title={agentStatus(t, agent)}>
          {isUsable(agent) ? agent.name : agent.name + ' · ' + agentStatus(t, agent)}
        </option>
      ))}
    </OptionSelect>
  );
}

export function FixedAgent({ name }: { name: string }) {
  const t = useT();
  return (
    <span
      className="inline-flex h-7 shrink-0 items-center px-2 py-0 text-[12.5px] font-medium whitespace-nowrap text-w-fg-3"
      title={t('screen.chat.agentFixed')}
    >
      <span className="sr-only">{t('nodeType.agent')}: </span>
      {name}
    </span>
  );
}
