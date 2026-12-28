import {
  AgentRefresh,
  Options,
  type OptionsProps,
  JsonControl,
  agentOption,
  agentStatus,
  isUsable,
  type AgentOption,
} from '../../forms';
import type { PluginInfo, WorkflowDefinition, AgentSettings } from '@yes-chef/core/api';
import { useId, useState, type ComponentProps, type ReactNode } from 'react';
import { useT, type Translate } from '../../i18n';
import type { useAgents } from '../../api';
import { AgentIcon, Button, ChoiceCardGroup, IconButton, Input, Select, Icons, cx } from '../../ui';
import { NodeIcon } from '../../graph/NodeIcon';
import { ProfileSelect } from '../../plugins/ProfileSelect';
import type { PluginCatalog } from '../../plugins/catalog';
import { at, type LocatedIssue } from '../../workflow';

export interface CatalogProps {
  agents: ReturnType<typeof useAgents>;
  catalog: PluginCatalog & { autoSelectProfile: boolean };
}
export interface PanelProps extends CatalogProps {
  definition: WorkflowDefinition;
  located: readonly LocatedIssue[];
  onChange(edit: (current: WorkflowDefinition) => WorkflowDefinition): void;
  onClose(): void;
}

export const fieldId = (field: string) => 'editor-field-' + field.replace(/[%\s]/g, encodeURIComponent);

export interface FieldNote {
  id?: string;
  error?: string;
  warning?: string;
}

export function noteAt(
  t: Translate,
  located: readonly LocatedIssue[],
  owner: { node?: string; trigger?: string },
  field: string,
): FieldNote {
  const found = at(located, owner, field);
  if (!found.length) return {};
  const text = (severity: string) =>
    found
      .filter((item) => item.severity === severity)
      .map((item) => t(item.issue))
      .join(' ') || undefined;
  return { id: fieldId(field), error: text('error'), warning: text('warning') };
}

export function withWarning(hint: ReactNode, warning: string | undefined): ReactNode {
  if (!warning) return hint;
  return (
    <>
      {hint ? <span className="block">{hint}</span> : null}
      <span className="vf-warning block text-w-amber">{warning}</span>
    </>
  );
}

type ValueControlProps = Omit<ComponentProps<typeof JsonControl>, 'error' | 'emptyError'> & { note?: FieldNote };

export function ValueControl({ note, required, hint, ...field }: ValueControlProps) {
  const t = useT();
  const emptyError = required
    ? t(field.kind === 'number' ? 'field.problem.number' : 'screen.editor.json.empty')
    : undefined;
  return <JsonControl {...field} emptyError={emptyError} {...feedback(note, hint)} />;
}

export function feedback(note?: FieldNote, hint?: ReactNode) {
  return { id: note?.id, error: note?.error, hint: withWarning(hint, note?.warning) };
}

interface ProfileFieldProps {
  catalog: CatalogProps['catalog'];
  plugin?: PluginInfo;
  type?: string;
  value?: string;
  note: FieldNote;
  onChange(id: string | undefined): void;
}

// When no plugin is present, retain the saved value as is. If only the type is missing, the user can explicitly
// remove it.
export function ProfileField({ catalog, plugin, type, value, note, onChange }: ProfileFieldProps) {
  const t = useT();
  if (!plugin) return null;
  if (type)
    return (
      <ProfileSelect
        key={plugin.id + '/' + type}
        profiles={catalog.profileQuery}
        autoSelect={catalog.autoSelectProfile}
        {...feedback(note)}
        plugin={plugin}
        type={type}
        value={value}
        onChange={onChange}
      />
    );
  if (value === undefined) return null;
  return (
    <div className="flex items-start gap-1">
      <Input {...feedback(note)} label={t('profile.select.label')} value={value} readOnly className="min-w-0 flex-1" />
      <IconButton
        label={t('screen.editor.profile.remove')}
        className="mt-6 shrink-0"
        onClick={() => onChange(undefined)}
      >
        <Icons.X size={14} />
      </IconButton>
    </div>
  );
}

interface ChoiceProps extends OptionsProps {
  label: string;
  onChange(value: string): void;
  hint?: string;
  note?: FieldNote;
  disabled?: boolean;
}
export function Choice({ label, value, onChange, hint, note, disabled, ...options }: ChoiceProps) {
  return (
    <Select
      disabled={disabled}
      label={label}
      value={value ?? ''}
      {...feedback(note, hint)}
      onChange={(e) => onChange(e.target.value)}
    >
      <Options value={value} {...options} />
    </Select>
  );
}

interface NameHeaderProps {
  node?: ComponentProps<typeof NodeIcon>['node'];
  plugins?: ComponentProps<typeof NodeIcon>['plugins'];
  label: string;
  name: string;
  placeholder: string;
  title: string;
  onChange(name: string): void;
  onClose?: () => void;
  note?: FieldNote;
  children: ReactNode;
}

/** Uses the same editor in the top section of the panel and in the trigger header. */
export function NameHeader({
  node,
  plugins,
  label,
  name,
  placeholder,
  title,
  onChange,
  onClose,
  note,
  children,
}: NameHeaderProps) {
  const t = useT();
  const feedbackId = useId();
  return (
    <>
      <header
        className={cx(
          'flex min-w-0 items-center gap-1.5',
          onClose && 'sticky top-0 z-10 -mx-4 border-b border-w-line bg-w-panel px-4 py-2',
        )}
      >
        <NodeIcon node={node} plugins={plugins} size={24} />
        <label className="group flex min-w-0 flex-1 items-center gap-1 rounded-md border border-transparent px-1.5 py-1 focus-within:border-w-blue hover:border-w-line-2">
          <input
            className="min-w-0 flex-1 truncate bg-transparent text-w-md font-semibold outline-none placeholder:text-w-fg"
            aria-label={label}
            id={note?.id}
            value={name}
            title={title}
            placeholder={placeholder}
            onChange={(event) => onChange(event.target.value)}
            aria-invalid={!!note?.error}
            aria-describedby={note?.error || note?.warning ? feedbackId : undefined}
          />
          <Icons.Pencil aria-hidden size={13} className="shrink-0 text-w-fg-3 group-focus-within:hidden" />
        </label>
        <div className="flex shrink-0 items-center gap-1">
          {children}
          {onClose && (
            <IconButton label={t('screen.editor.closePanel')} onClick={onClose}>
              <Icons.X size={16} />
            </IconButton>
          )}
        </div>
      </header>
      {(note?.error || note?.warning) && (
        <p id={feedbackId} className={note.error ? 'w-field-error' : 'w-hint text-w-amber'}>
          {note.error ?? note.warning}
        </p>
      )}
    </>
  );
}

export function UndoChange({ onUndo }: { onUndo(): void }) {
  const t = useT();
  return (
    <Button variant="quiet" className="self-start" onClick={onUndo}>
      <Icons.Undo2 size={14} />
      {t('screen.editor.undoChoice')}
    </Button>
  );
}

// Effort belongs to a model. Permissions belong to an agent.
export function useAgentFields<T extends AgentSettings>(
  query: CatalogProps['agents'],
  value: T,
  update: (value: T) => void,
  note: (field: keyof AgentSettings) => FieldNote,
) {
  const t = useT();
  const [previous, setPrevious] = useState<AgentSettings>();
  const agents = query.data ?? [];
  const info = agents.find((item) => item.id === value.agent);
  const option = (key: AgentOption) => {
    const props = agentOption(t, info, key, value.model);
    if (key === 'effort' && !props.options.length && !value.effort) return null;
    return (
      <Choice
        {...props}
        value={value[key]}
        note={note(key)}
        disabled={!info || (key === 'model' && !isUsable(info))}
        onChange={(id) => {
          setPrevious(undefined);
          if (key === 'model') update({ ...value, model: id, effort: undefined });
          else update({ ...value, [key]: id || undefined });
        }}
      />
    );
  };
  const options = agents.map((a) => ({
    value: a.id,
    title: a.name,
    description: agentStatus(t, a),
    icon: <AgentIcon agent={a.id} size={19} />,
    disabled: !isUsable(a),
  }));
  if (value.agent && !info) {
    options.push({
      value: value.agent,
      title: value.agent,
      description: t(query.isPending ? 'common.loading' : 'screen.editor.agentMissing'),
      icon: <AgentIcon agent={value.agent} size={19} />,
      disabled: true,
    });
  }
  const hint = query.isPending
    ? t('common.loading')
    : query.isError
      ? t('agent.queryFailed')
      : !agents.length
        ? t('agent.none')
        : undefined;
  const selection = (
    <div className="flex min-w-0 flex-col gap-3">
      <ChoiceCardGroup
        label={t('nodeType.agent')}
        options={options}
        value={value.agent}
        {...feedback(note('agent'), hint)}
        onChange={(agent) => {
          const { agent: current, model, effort, permission } = value;
          setPrevious(model || effort || permission ? { agent: current, model, effort, permission } : undefined);
          update({ ...value, agent, model: '', effort: undefined, permission: undefined });
        }}
      />
      {!query.isPending && !agents.some(isUsable) && <AgentRefresh query={query} />}
      {option('model')}
      {option('effort')}
      {previous && (
        <UndoChange
          onUndo={() => {
            update({ ...value, ...previous });
            setPrevious(undefined);
          }}
        />
      )}
    </div>
  );
  return { info, selection, permission: option('permission') };
}

export function Problems({ label, problems }: { label: string; problems: readonly LocatedIssue[] }) {
  const t = useT();
  if (!problems.length) return null;
  return (
    <ul aria-label={label} className="flex flex-col gap-1">
      {problems.map((item, index) => (
        <li key={index} className={item.severity === 'error' ? 'w-field-error' : 'w-hint text-w-amber'}>
          {t(item.issue)}
        </li>
      ))}
    </ul>
  );
}
