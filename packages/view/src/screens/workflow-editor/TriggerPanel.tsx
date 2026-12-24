import { NodeIcon, ReferenceLabel } from '../../graph/NodeIcon';
import * as json from '../../json';
import type * as Api from '@yes-chef/core/api';
import { useState } from 'react';
import {
  triggerNodes,
  cliCommand,
  schemaTypeLabel,
  TRIGGER_KINDS,
  triggerCaption,
  triggerLabel,
  at,
  type LocatedIssue,
} from '../../workflow';
import { useT } from '../../i18n';
import { SchemaFields } from '../../forms';
import { schemaDefaults } from '../../forms/schema';
import { Alert, Button, ChoiceCardGroup, IconButton, Input, Menu, EnumSelect, Textarea, Icons } from '../../ui';
import * as Fields from './fields';
import * as ops from './ops';
import { fitsKind, valueKind } from './value';
import { ScheduleField } from './ScheduleField';
import { SchemaEditor, schemaExample } from './SchemaEditor';

const modeIcons = { manual: Icons.Keyboard, list: Icons.ListChecks, cron: Icons.CalendarClock, cli: Icons.Terminal };

export const triggerDomId = (id: string) => `editor-trigger-${id}`;
export const blockFieldDomId = (field: 'title' | 'input' | 'triggers') => `editor-start-${field}`;

export function AddTriggerButton({ onAdd }: { onAdd(on: Api.TriggerOn): void }) {
  const t = useT();
  return (
    <Menu
      label={t('screen.editor.addTrigger')}
      labelIcon={<Icons.Plus size={14} />}
      items={TRIGGER_KINDS.map((on) => {
        const Icon = modeIcons[on];
        return { label: t(`triggerType.${on}`), icon: <Icon size={15} />, onSelect: () => onAdd(on) };
      })}
    />
  );
}

export function StartPanel({
  definition,
  onChange,
  located,
  onClose,
  onSelect,
}: Fields.PanelProps & { onSelect(id: string): void }) {
  const t = useT();
  const note = (field: string) => Fields.noteAt(t, located, {}, field);
  const general = at(located, {}).filter((item) => item.field === 'start' || item.field === 'ui');
  const batch = definition.taskMode === 'batch';
  const [count, setCount] = useState(3);
  const value = definition.input ? schemaExample(definition.input) : t('form.text');
  return (
    <section className="flex min-w-0 flex-col gap-4 px-4 pb-4" aria-labelledby={blockFieldDomId('title')}>
      <header className="sticky top-0 z-10 -mx-4 flex items-center gap-2 border-b border-w-line bg-w-panel px-4 py-3">
        <NodeIcon start />
        <h2 className="flex-1 text-w-md font-semibold" tabIndex={-1} id={blockFieldDomId('title')}>
          {t('start.title')}
        </h2>
        <IconButton label={t('screen.editor.closePanel')} onClick={onClose}>
          <Icons.X size={16} />
        </IconButton>
      </header>
      <Fields.Problems label={t('screen.editor.triggers.problems')} problems={general} />
      <ChoiceCardGroup
        label={t('start.mode')}
        value={definition.taskMode ?? 'each'}
        options={[
          {
            value: 'each',
            title: t('start.each'),
            description: t('start.eachHint'),
            icon: <Icons.ListChecks size={18} />,
          },
          {
            value: 'batch',
            title: t('start.batch'),
            description: t('start.batchHint'),
            icon: <Icons.Layers size={18} />,
          },
        ]}
        onChange={(mode) =>
          onChange((current) => ops.omitUndefined({ ...current, taskMode: mode === 'batch' ? mode : undefined }))
        }
        {...Fields.feedback(note('taskMode'), t(batch ? 'start.scopeBatch' : 'start.scopeEach'))}
      />
      <div className="flex flex-col gap-2 rounded-w-lg border border-w-line bg-w-sunken p-3">
        <div className="flex items-center justify-between gap-2">
          <span className="w-label">{t('start.preview')}</span>
          <div role="group" aria-label={t('start.count')} className="flex gap-1">
            {[0, 1, 3].map((n) => (
              <Button
                key={n}
                aria-pressed={count === n}
                variant={count === n ? 'primary' : 'quiet'}
                onClick={() => setCount(n)}
              >
                {t('start.n', { count: n })}
              </Button>
            ))}
          </div>
        </div>
        <div className="text-w-md font-semibold text-w-blue" aria-live="polite">
          {t('start.result', { count, tasks: batch ? Math.min(count, 1) : count })}
        </div>
        {count ? (
          <>
            <span className="w-hint">
              {t('start.payload', {
                type: batch
                  ? t('graph.type.array')
                  : definition.input
                    ? schemaTypeLabel(definition.input, t)
                    : t('form.text'),
              })}
            </span>
            <pre className="w-mono w-scroll max-h-44 overflow-auto text-w-sm break-words whitespace-pre-wrap">
              {json.jsonText(batch ? Array(count).fill(value) : value)}
            </pre>
          </>
        ) : (
          <span className="w-hint">{t('start.empty')}</span>
        )}
      </div>
      <div className="border-t border-w-line pt-3">
        <SchemaEditor
          showExample={false}
          id={blockFieldDomId('input')}
          label={t('schema.input')}
          textLabel={t('form.text')}
          textHint={t('screen.editor.schemaEdit.inputTextHint')}
          value={definition.input}
          onChange={(input) => onChange((current) => ops.omitUndefined({ ...current, input }))}
          note={note('input')}
        />
        <p className="w-hint mt-2">{t('start.schema')}</p>
      </div>
      <section className="flex flex-col gap-1 border-t border-w-line pt-3">
        <h3 id={blockFieldDomId('triggers')} tabIndex={-1} className="w-label">
          {t('screen.editor.triggerList')}
        </h3>
        {definition.triggers.length === 0 && <p className="w-hint text-w-amber">{t('screen.editor.noTrigger')}</p>}
        {triggerNodes(definition).map(({ id, trigger }) => (
          <button type="button" key={id} className="w-menu-item" onClick={() => onSelect(id)}>
            <Icons.Flag size={14} className="text-w-green" />
            <span className="flex-1 truncate">{triggerLabel(trigger, t, definition.triggers)}</span>
            <Icons.ChevronRight size={14} />
          </button>
        ))}
      </section>
    </section>
  );
}

interface TriggerPanelProps extends Fields.PanelProps {
  workflowId?: string;
  entry: ReturnType<typeof triggerNodes>[number];
  onDelete(): void;
  onStart(): void;
}

export function TriggerPanel({ entry, definition, onChange, located, onDelete, onStart, ...props }: TriggerPanelProps) {
  const t = useT();
  const { trigger, index, key } = entry;
  const owner = { trigger: trigger.id };
  return (
    <div className="px-4 pb-4">
      <h2 className="sr-only">{t('trigger.title')}</h2>
      <TriggerCard
        {...props}
        domId={triggerDomId(key)}
        trigger={trigger}
        definition={definition}
        update={(next) => (next ? onChange((current) => ops.editTrigger(current, index, next)) : onDelete())}
        note={(field) => Fields.noteAt(t, located, owner, field)}
        problems={at(located, owner).filter((item) => !item.field)}
      />
      <button
        type="button"
        onClick={onStart}
        className="mt-4 flex w-full items-center gap-2 rounded-w border border-w-line bg-w-sunken p-3 text-w-sm hover:bg-w-hover"
      >
        <Icons.Funnel size={15} className="text-w-blue" />
        {t('start.title')}
        <span className="ml-auto text-w-fg-2">
          {t(definition.taskMode === 'batch' ? 'start.batchHint' : 'start.eachHint')}
        </span>
        <Icons.ChevronRight size={15} />
      </button>
    </div>
  );
}

interface TriggerFieldsProps extends Fields.CatalogProps {
  trigger: Api.TriggerDefinition;
  definition: Api.WorkflowDefinition;
  update(next: Api.TriggerDefinition): void;
  note(field: string): Fields.FieldNote;
}

interface CardProps extends TriggerFieldsProps {
  domId: string;
  onClose(): void;
  workflowId?: string;
  update(next?: Api.TriggerDefinition): void;
  problems: readonly LocatedIssue[];
}

function TriggerCard({ domId, workflowId, problems, onClose, ...fields }: CardProps) {
  const { trigger, definition, update, note } = fields;
  const t = useT();
  const [previous, setPrevious] = useState<Api.TriggerDefinition>();
  const name = triggerLabel(trigger, t, definition.triggers);
  const caption = triggerCaption(trigger, t, definition.triggers);
  const { from } = trigger;
  const cron = trigger.on === 'cron';
  // Only settings from just before the transition are restored. Values entered afterward are not overwritten.
  function edit(next: Api.TriggerDefinition) {
    setPrevious(undefined);
    update(next);
  }
  function changeMode(next: Api.TriggerDefinition) {
    const removed = (['cron', 'from', 'input', 'inputs', 'each'] as const).some(
      (key) => trigger[key] !== undefined && next[key] === undefined,
    );
    setPrevious(removed ? trigger : undefined);
    update(next);
  }
  return (
    <section id={domId} tabIndex={-1} aria-label={caption} className="min-w-0 scroll-mt-14">
      <Fields.NameHeader
        label={t('screen.editor.trigger.name')}
        title={name}
        placeholder={name}
        name={trigger.name ?? ''}
        note={note('name')}
        onChange={(name) => update({ ...trigger, name: name || undefined })}
        onClose={onClose}
      >
        <IconButton label={t('screen.editor.trigger.remove', { name: caption })} onClick={() => update()}>
          <Icons.Trash2 size={14} />
        </IconButton>
      </Fields.NameHeader>
      <div>
        <div className="mt-3 flex min-w-0 flex-col gap-3">
          <Fields.Problems label={t('screen.editor.trigger.problems')} problems={problems} />
          <ChoiceCardGroup
            label={t('trigger.on')}
            options={TRIGGER_KINDS.map((on) => {
              const Icon = modeIcons[on];
              return {
                value: on,
                title: t(`triggerType.${on}`),
                description: t(`trigger.mode.${on}`),
                icon: <Icon size={18} />,
              };
            })}
            value={trigger.on}
            onChange={(on) => changeMode(ops.setTriggerOn(trigger, on))}
            {...Fields.feedback(note('on'), cron ? t('schedule.usage') : undefined)}
          />
          {previous && <Fields.UndoChange onUndo={() => edit({ ...previous, name: trigger.name })} />}
          {trigger.on === 'cli' ? (
            <p className="w-hint">
              {t('screen.editor.trigger.cliHint')}{' '}
              <code className="w-mono">
                {cliCommand(
                  workflowId ?? 'ID',
                  definition.triggers.filter((t) => t.on === 'cli').length > 1 ? trigger.id : undefined,
                )}{' '}
                &lt; input.json
              </code>
              {workflowId === undefined ? <span className="block">{t('screen.editor.trigger.cliIdLater')}</span> : null}
            </p>
          ) : cron ? (
            <>
              <ScheduleField
                value={trigger.cron ?? ''}
                onChange={(cron) => edit({ ...trigger, cron })}
                note={note('cron')}
              />
              <ChoiceCardGroup
                label={t('screen.editor.trigger.inputFrom')}
                options={[
                  {
                    value: 'single',
                    title: t('trigger.inputFrom.fixed'),
                    description: t('screen.editor.trigger.fixedHint'),
                    icon: <Icons.Pin size={18} />,
                  },
                  {
                    value: 'list',
                    title: t('screen.editor.trigger.inputFrom.each'),
                    description: t('screen.editor.trigger.listHint'),
                    icon: <Icons.ListChecks size={18} />,
                  },
                ]}
                value={from === undefined ? 'single' : 'list'}
                onChange={(value) => changeMode(ops.setTriggerListed(trigger, value === 'list'))}
              />
              {from ? <ListFields {...fields} update={edit} from={from} /> : <FixedInput {...fields} update={edit} />}
            </>
          ) : trigger.on === 'list' ? (
            <ListFields {...fields} update={edit} from={from ?? ops.newSource('values')} />
          ) : null}
        </div>
      </div>
    </section>
  );
}

function FixedInput({ trigger, definition, update, note }: TriggerFieldsProps) {
  const t = useT();
  // If no input schema is provided, input is treated as text.
  const schema = definition.input;
  const label = t('screen.editor.trigger.input');
  const hint = t('screen.editor.trigger.inputHint');
  const issue = note('input');
  const plain = schema === undefined;
  const [asJson, setJson] = useState(false);
  const [invalid, setInvalid] = useState(false);
  const { input } = trigger;
  const value = input !== undefined && typeof input !== 'string' ? input.value : undefined;
  const setValue = (next: Api.JsonValue | undefined) =>
    update({ ...trigger, input: next === undefined ? undefined : { value: next } });
  // Object properties are filled according to the run format. If the existing value differs, the original is
  // opened as JSON.
  const canUseFields =
    !plain &&
    json.propertyNames(schema).length > 0 &&
    schema.type === 'object' &&
    (value === undefined ||
      (json.isRecord(value) &&
        Object.entries(value).every(([name, data]) => {
          const property = json.propertySchema(schema, name);
          return property && fitsKind(valueKind(property), property, data);
        })));
  if (canUseFields && !asJson) {
    return (
      <fieldset className="flex min-w-0 flex-col gap-2">
        <legend className="w-label mb-1.5">{label}</legend>
        <SchemaFields schema={schema} value={value ?? {}} onChange={setValue} onProblemChange={setInvalid} />
        <div className="flex flex-wrap items-center gap-2">
          {value === undefined && !json.requiredNames(schema).length ? (
            <Button onClick={() => setValue({})}>{t('screen.editor.trigger.emptyObject')}</Button>
          ) : null}
          <Button variant="quiet" disabled={invalid} onClick={() => setJson(true)}>
            {t('screen.editor.schemaEdit.json')}
          </Button>
        </div>
        <p className="w-hint">{Fields.withWarning(hint, issue.warning)}</p>
        {issue.error ? <Alert>{issue.error}</Alert> : null}
      </fieldset>
    );
  }
  return plain ? (
    <Textarea
      rows={2}
      label={label}
      value={json.displayValue(value)}
      onChange={(event) => setValue(event.target.value || undefined)}
      {...Fields.feedback(issue, hint)}
    />
  ) : (
    <>
      <Fields.ValueControl
        kind="json"
        label={label}
        rows={4}
        value={value}
        onChange={(next) => {
          setJson(true);
          setValue(next);
        }}
        onProblemChange={setInvalid}
        hint={hint}
        note={issue}
      />
      {canUseFields ? (
        <Button variant="quiet" className="self-start" disabled={invalid} onClick={() => setJson(false)}>
          {t('screen.editor.trigger.fields')}
        </Button>
      ) : null}
    </>
  );
}

function ListFields({ from, ...fields }: TriggerFieldsProps & { from: Api.ItemSource }) {
  const { trigger, update, note } = fields;
  const t = useT();
  const { agents, catalog } = fields;
  const { plugins } = catalog;
  const kind = ops.sourceKind(from);
  const firstUse = plugins.sourceOptions[0]?.id;
  const setFrom = (next: Api.ItemSource) => update({ ...trigger, from: next });
  /**
   * When a data source is selected, the plugin's setting profile and settings are reset and reconfigured,
   * starting with default values.
   */
  const choose = (use: string) => {
    const params = schemaDefaults(plugins.source(use)?.source.params);
    setFrom(Object.keys(params).length > 0 ? { use, params } : ops.newSource('use', use));
  };

  function changeSource(next: ops.SourceKind) {
    if (next === 'use') return choose(firstUse ?? '');
    setFrom(ops.newSource(next));
  }
  const labels = {
    values: t('trigger.values'),
    use: t('screen.editor.trigger.source.use'),
    agent: t('nodeType.agent'),
  };

  return (
    <>
      {trigger.on === 'cron' && (
        <ChoiceCardGroup
          label={t('screen.editor.trigger.each')}
          options={[
            {
              value: 'new',
              title: t('trigger.each.new'),
              description: t('screen.editor.trigger.each.newHint'),
              icon: <Icons.ListPlus size={18} />,
            },
            {
              value: 'all',
              title: t('trigger.each.all'),
              description: t('screen.editor.trigger.each.allHint'),
              icon: <Icons.Layers size={18} />,
            },
          ]}
          value={trigger.each ?? 'new'}
          onChange={(mode) => update({ ...trigger, each: mode === 'all' ? mode : undefined })}
          {...Fields.feedback(note('each'), trigger.each === 'all' ? undefined : t('screen.editor.trigger.eachHint'))}
        />
      )}
      <EnumSelect
        label={t('screen.editor.trigger.source')}
        values={['values', 'use', 'agent']}
        value={kind}
        display={(key) => labels[key]}
        disabledOption={(key) => key === 'use' && firstUse === undefined}
        onChange={changeSource}
        {...Fields.feedback(note('from'))}
      />
      {'values' in from ? (
        <FixedSourceField from={from} setFrom={setFrom} note={note} />
      ) : 'use' in from ? (
        <PluginSourceFields from={from} catalog={catalog} choose={choose} setFrom={setFrom} note={note} />
      ) : (
        <AgentSourceFields agents={agents} from={from} setFrom={setFrom} note={note} />
      )}
      <ItemBindings {...fields} />
    </>
  );
}

interface SourceProps<T extends Api.ItemSource> {
  from: T;
  setFrom(from: Api.ItemSource): void;
  note(field: string): Fields.FieldNote;
}

function FixedSourceField({ from, setFrom, note }: SourceProps<Api.FixedSource>) {
  const t = useT();
  // If the original cannot be restored line by line as a string, JSON editing is retained.
  const lines = (value: string) => value.split('\n').filter((line) => line.trim() !== '');
  const [text, setText] = useState(() =>
    from.values.every((item) => typeof item === 'string' && item.trim() && !/[\r\n]/.test(item))
      ? from.values.join('\n')
      : undefined,
  );
  const label = t('screen.editor.trigger.values');
  const issue = note('from.values');
  if (text === undefined)
    return (
      <Fields.ValueControl
        kind="array"
        label={label}
        value={from.values}
        required
        hint={t('screen.editor.trigger.arrayHint')}
        note={issue}
        onChange={(values) => {
          if (Array.isArray(values)) setFrom({ values });
        }}
      />
    );
  return (
    <Textarea
      label={label}
      rows={4}
      value={text}
      onChange={(event) => {
        setText(event.target.value);
        setFrom({ values: lines(event.target.value) });
      }}
      {...Fields.feedback(issue, t('screen.editor.trigger.valuesHint'))}
    />
  );
}

interface PluginSourceProps extends SourceProps<Api.PluginSource> {
  catalog: Fields.CatalogProps['catalog'];
  choose(use: string): void;
}

function PluginSourceFields({ from, catalog, choose, setFrom, note }: PluginSourceProps) {
  const { plugins } = catalog;
  const t = useT();
  const found = plugins.source(from.use);
  const paramsNote = note('from.params');

  return (
    <>
      <Fields.Choice
        label={t('screen.editor.trigger.source.use')}
        value={from.use}
        onChange={choose}
        hint={found?.source.description}
        note={note('from.use')}
        options={plugins.sourceOptions}
      />
      <Fields.ProfileField
        catalog={catalog}
        plugin={found?.plugin}
        type={found?.source.profile}
        value={from.profile}
        note={note('from.profile')}
        onChange={(profile) => setFrom(ops.omitUndefined({ ...from, profile }))}
      />
      {found?.source.params ? (
        <SchemaFields
          schema={found.source.params}
          value={from.params ?? {}}
          onChange={(params) =>
            setFrom(ops.omitUndefined({ ...from, params: Object.keys(params).length > 0 ? params : undefined }))
          }
        />
      ) : null}
      {paramsNote.warning ? <p className="w-hint text-w-amber">{paramsNote.warning}</p> : null}
      {paramsNote.error ? <p className="w-field-error">{paramsNote.error}</p> : null}
    </>
  );
}

function AgentSourceFields({
  agents,
  from,
  setFrom,
  note,
}: SourceProps<Api.AgentSource> & Pick<Fields.CatalogProps, 'agents'>) {
  const t = useT();
  const source = from.agent;
  const setSource = (next: Api.AgentSource['agent']) => setFrom({ agent: ops.omitUndefined(next) });
  const fields = Fields.useAgentFields(agents, source, setSource, (key) =>
    note(key === 'agent' ? 'from.agent' : `from.agent.${key}`),
  );
  return (
    <>
      {fields.selection}
      {fields.permission}
      <Textarea
        label={t('screen.editor.prompt')}
        rows={5}
        value={source.prompt}
        onChange={(event) => setSource({ ...source, prompt: event.target.value })}
        {...Fields.feedback(note('from.agent.prompt'), t('screen.editor.trigger.promptHint'))}
      />
    </>
  );
}

function ItemBindings({ trigger, definition, update, note, catalog }: TriggerFieldsProps) {
  const t = useT();
  const names = json.propertyNames(definition.input);
  const required = json.requiredNames(definition.input);
  const inputs = trigger.inputs ?? {};
  // We should also display field names not present in the input schema so that we can report and remove the issue
  // (`trigger-input-unknown`).
  const rows = [...names, ...Object.keys(inputs).filter((name) => !names.includes(name))];
  const single = rows.length === 0 || trigger.input !== undefined;
  const [custom, setCustom] = useState(trigger.inputs !== undefined);
  const mapped = custom || trigger.inputs !== undefined;
  const from = trigger.from;
  const output = from && 'use' in from ? catalog.plugins.source(from.use)?.source.output : undefined;
  const example = output ?? (!mapped && !trigger.input ? definition.input : undefined);
  const data = example ? schemaExample(example) : '…';
  // Since "input" and "inputs" are not used together, specifying one implies removing the other.
  function field(name?: string) {
    const binding = name === undefined ? trigger.input : json.own(inputs, name);
    const issue = note(name === undefined ? 'input' : `inputs.${name}`);
    const label =
      name === undefined
        ? t('screen.editor.trigger.item')
        : required.includes(name)
          ? t('screen.editor.inputs.required', { name })
          : name;
    function set(value?: Api.Binding) {
      if (name === undefined) return update({ ...trigger, input: value, inputs: undefined });
      const next = json.setProperty(inputs, name, value);
      update({ ...trigger, input: undefined, inputs: Object.keys(next).length ? next : undefined });
    }
    if (typeof binding === 'object')
      return (
        <Fields.ValueControl
          key={name}
          label={label}
          kind="json"
          value={binding.value}
          note={issue}
          hint={t('screen.editor.value.jsonHint')}
          onChange={(value) => set(value === undefined ? undefined : { value })}
        />
      );
    return (
      <Input
        key={name}
        label={label}
        value={binding ?? ''}
        preview={
          binding ? (
            <ReferenceLabel
              className="font-medium text-w-blue"
              part={{ kind: 'chip', origin: 'trigger', label: binding }}
            />
          ) : null
        }
        spellCheck={false}
        autoComplete="off"
        onChange={(event) => set(event.target.value || undefined)}
        {...Fields.feedback(issue, name === undefined && t('screen.editor.trigger.itemHint'))}
      />
    );
  }

  return (
    <>
      {from && !('values' in from) && (
        <details className="rounded-w border border-w-line bg-w-sunken px-3 py-2 text-w-sm">
          <summary className="cursor-pointer text-w-fg-2">{t('start.sourceShape')}</summary>
          <p className="w-hint my-2">
            {t('start.itemShape', { type: example ? schemaTypeLabel(example, t) : t('start.bySource') })}
          </p>
          <pre className="w-mono w-scroll max-h-48 overflow-auto break-words whitespace-pre-wrap">
            {json.jsonText([{ id: '1', title: t('start.itemTitle'), data }])}
          </pre>
        </details>
      )}
      {single && field()}
      {!single ? (
        <fieldset className="flex flex-col gap-3">
          <legend className="w-label mb-1.5">{t('screen.editor.trigger.mapping')}</legend>
          <EnumSelect
            label={t('start.map')}
            values={['whole', 'fields']}
            value={mapped ? 'fields' : 'whole'}
            display={(key) => t(key === 'whole' ? 'start.whole' : 'start.fields')}
            onChange={(key) => {
              setCustom(key === 'fields');
              if (key === 'whole') update({ ...trigger, inputs: undefined, input: undefined });
            }}
          />
          {mapped && (
            <>
              <p className="w-hint">{t('screen.editor.trigger.mappingHint')}</p>
              {rows.map((name) => field(name))}
            </>
          )}
        </fieldset>
      ) : null}
    </>
  );
}
