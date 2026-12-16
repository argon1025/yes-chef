import { readFieldText } from '../../forms/schema';
import * as json from '../../json';
import type * as Api from '@yes-chef/core/api';
import { useState } from 'react';
import { CONDITION_OPS, EMPTY_OPS, nodeName, at } from '../../workflow';
import { useT } from '../../i18n';
import { Button, Input, ChoiceCardGroup, IconButton, EnumSelect, Switch, Icons } from '../../ui';
import * as Fields from './fields';
import { nextId, omitUndefined, replaceNode } from './ops';
import { SchemaEditor } from './SchemaEditor';
import { refOptions, sessionSources } from './refs';
import { PromptField, RefChoiceField, ValueField, type Variables } from './ValueField';

interface NodePanelProps extends Fields.PanelProps {
  node: Api.NodeDefinition;
  onDelete(): void;
  onDuplicate(): void;
  wide: boolean;
  onToggleWide(): void;
}

export function NodePanel({ node, definition, located, onChange, catalog, agents, ...panel }: NodePanelProps) {
  const { onDelete, onClose, onDuplicate, wide, onToggleWide } = panel;
  const t = useT();
  const { plugins } = catalog;
  const owner = { node: node.id };
  const note = (field: string) => Fields.noteAt(t, located, owner, field);
  const update = (next: Api.NodeDefinition) => onChange((current) => replaceNode(current, omitUndefined(next)));
  const name = note('name');
  const sources = refOptions(definition, node.id, plugins, t);
  const fields = { catalog, agents, variables: { definition, sources, plugins }, update, note };
  const general = at(located, owner).filter((item) => item.field === undefined || !SHOWN[node.type](item.field));

  return (
    <section
      id="editor-node"
      tabIndex={-1}
      aria-labelledby="editor-node-title"
      className="node-editor mx-auto flex max-w-[1240px] flex-col gap-4 px-4 pb-4"
      data-wide={wide && node.type === 'agent'}
    >
      <h2 id="editor-node-title" className="sr-only">
        {nodeName(node)}
      </h2>
      <Fields.NameHeader
        node={node}
        plugins={plugins}
        label={t('common.name')}
        title={nodeName(node)}
        placeholder={t('common.name')}
        name={node.name}
        onChange={(name) => update({ ...node, name })}
        note={name}
        onClose={onClose}
      >
        <Button variant="quiet" onClick={onToggleWide} aria-pressed={wide}>
          {wide ? t('screen.editor.collapse') : t('screen.editor.expand')}
        </Button>
      </Fields.NameHeader>
      <Fields.Problems label={t('screen.editor.node.problems')} problems={general} />
      <div className="node-editor-columns">
        <div className="flex min-w-0 flex-col gap-4">
          {node.type === 'agent' && <AgentFields {...fields} node={node} />}
          {node.type === 'user-input' && <UserInputFields {...fields} node={node} />}
          {node.type === 'switch' && <SwitchFields {...fields} node={node} />}
          {node.type === 'end' && <EndFields {...fields} node={node} />}
          {node.type === 'condition' && <ConditionFields {...fields} node={node} />}
          {node.type === 'plugin' && <PluginFields {...fields} node={node} />}
        </div>
        <div className="flex min-w-0 flex-col gap-4">
          {node.type === 'agent' && <RunSettings {...fields} node={node} />}
          {/*
           * The first node can also be removed. Removal breaks the connection from the start block and triggers
           * validation.
           */}
          <div className="flex flex-wrap justify-between gap-1.5 border-t border-w-line pt-4">
            <Button onClick={onDuplicate}>{t('screen.editor.duplicateNode')}</Button>
            <Button variant="danger" className="self-start" onClick={onDelete}>
              {t('screen.editor.node.delete')}
            </Button>
          </div>
        </div>
      </div>
    </section>
  );
}

/**
 * Issue fields that each node type shows next to an input. Node IDs have no input, so ID issues (e.g.,
 * `duplicate-id`) appear in the list above.
 */
const SHOWN: Record<Api.NodeDefinition['type'], (field: string) => boolean> = {
  agent: (field) => ['name', 'agent', 'model', 'permission', 'prompt', 'session', 'output'].includes(field),
  'user-input': (field) => ['name', 'question', 'initial'].includes(field),
  switch: (field) => ['name', 'left'].includes(field),
  end: (field) => ['name', 'memo', 'outcome'].includes(field),
  condition: (field) => ['name', 'left', 'right'].includes(field),
  plugin: (field) => ['name', 'use', 'profile'].includes(field) || field.startsWith('inputs.'),
};

interface FieldsProps<T extends Api.NodeDefinition> extends Fields.CatalogProps {
  node: T;
  variables: Variables;
  update(node: T): void;
  note(field: string): Fields.FieldNote;
}

function PauseAfter<T extends Api.PluginNode | Api.AgentNode>({
  node,
  update,
}: Pick<FieldsProps<T>, 'node' | 'update'>) {
  const t = useT();
  return (
    <Switch
      label={t('screen.editor.pauseAfter')}
      hint={t('screen.editor.pauseAfterHint')}
      checked={!!node.pauseAfter}
      onChange={(checked) => update({ ...node, pauseAfter: checked || undefined })}
    />
  );
}

function AgentFields({ node, update, note, variables }: FieldsProps<Api.AgentNode>) {
  const t = useT();
  return (
    <>
      <PromptField
        label={t('screen.editor.prompt')}
        prompt={node.prompt}
        onChange={(prompt) => update({ ...node, prompt })}
        {...variables}
        hint={t('screen.editor.promptHint')}
        note={note('prompt')}
      />
      <SchemaEditor
        label={t('schema.output')}
        textLabel={t('form.markdown')}
        textHint={t('screen.editor.schemaEdit.outputTextHint')}
        value={node.output}
        onChange={(output) => update({ ...node, output })}
        note={note('output')}
      />
    </>
  );
}

function RunSettings({ node, variables: { definition }, update, note, agents }: FieldsProps<Api.AgentNode>) {
  const t = useT();
  const fields = Fields.useAgentFields(agents, node, update, note);
  const session = node.session?.mode === 'continue' ? node.session : undefined;
  const [lastSession, setLastSession] = useState<typeof session>();
  const sessionNote = note('session');
  const permission = note('permission');
  const nodeDefault = fields.info?.nodeDefaultPermission;
  const defaultLabel = fields.info?.permissionModes.find((p) => p.id === nodeDefault)?.label ?? nodeDefault;
  const advanced = !!(
    node.permission ||
    session ||
    sessionNote.error ||
    sessionNote.warning ||
    permission.error ||
    permission.warning
  );
  const setSession = (next?: Api.SessionSetting) => update({ ...node, session: next && omitUndefined(next) });
  return (
    <fieldset className="flex min-w-0 flex-col gap-3 rounded-[10px] border border-w-line-2 bg-w-raised p-3">
      <legend className="px-1.5 font-semibold">{t('screen.editor.runOptions')}</legend>
      {fields.selection}
      {defaultLabel && (node.permission ?? nodeDefault) === nodeDefault && (
        <p className="w-hint text-w-amber">{t('screen.editor.nodePermission', { mode: defaultLabel })}</p>
      )}
      <details open={advanced}>
        <summary className="cursor-pointer text-w-sm font-medium text-w-fg-2 hover:text-w-fg">
          {t('screen.editor.advanced')}
        </summary>
        <div className="mt-3 flex flex-col gap-3">
          {fields.permission}
          <ChoiceCardGroup
            layout="rows"
            label={t('screen.editor.session')}
            value={session?.mode ?? 'new'}
            {...Fields.feedback(session ? undefined : sessionNote)}
            options={[
              {
                value: 'new',
                title: t('screen.editor.session.new'),
                description: t('screen.editor.session.newHint'),
                icon: <Icons.MessageSquarePlus size={18} />,
              },
              {
                value: 'continue',
                title: t('screen.editor.session.continue'),
                description: t('screen.editor.session.continueHint'),
                icon: <Icons.MessagesSquare size={18} />,
              },
            ]}
            onChange={(mode) => {
              if (mode === 'new') setLastSession(session);
              setSession(mode === 'continue' ? (lastSession ?? { mode, from: '' }) : undefined);
            }}
          />
          {session && (
            <Fields.Choice
              label={t('screen.editor.session.from')}
              value={session.from}
              options={sessionSources(definition, node, t)}
              required
              placeholder={t('agent.session.select')}
              hint={t('screen.editor.session.fromHint')}
              note={sessionNote}
              onChange={(from) => setSession({ ...session, from })}
            />
          )}
          {session && fields.info?.supports.compact && (
            <Switch
              label={t('agent.compact')}
              checked={session.compact === true}
              onChange={(checked) => setSession({ ...session, compact: checked || undefined })}
            />
          )}
        </div>
      </details>
      <PauseAfter node={node} update={update} />
    </fieldset>
  );
}

function PluginFields({ node, variables, update, note, catalog }: FieldsProps<Api.PluginNode>) {
  const t = useT();
  const found = catalog.plugins.node(node.use);
  const useNote = note('use');
  const input = found?.node.input;
  const names = json.propertyNames(input);
  const required = json.requiredNames(input);
  const inputs = node.inputs ?? {};
  const extra = Object.keys(inputs).filter((name) => !names.includes(name));

  const setInput = (name: string, binding: Api.NodeBinding | undefined) => {
    const next = json.setProperty(inputs, name, binding);
    update({ ...node, inputs: Object.keys(next).length ? next : undefined });
  };

  const optional = names.filter((name) => !required.includes(name));
  const showOptional =
    !required.length ||
    optional.some((name) => {
      const feedback = note(`inputs.${name}`);
      return json.own(inputs, name) !== undefined || feedback.error || feedback.warning;
    });
  function renderField(name: string) {
    const obsolete = extra.includes(name);
    const label = json.inputTitle(input, name);
    const value = json.own(inputs, name);
    const isRequired = required.includes(name);
    const schema = json.propertySchema(input, name);
    const description = typeof schema?.description === 'string' ? schema.description : undefined;
    return (
      <ValueField
        key={name}
        missing={isRequired && value === undefined}
        label={isRequired ? t('screen.editor.inputs.required', { name: label }) : label}
        binding={value}
        onChange={(binding) => setInput(name, binding)}
        {...variables}
        schema={schema}
        note={note(`inputs.${name}`)}
        hint={obsolete ? t('screen.editor.inputs.extra') : description}
        action={
          obsolete && (
            <IconButton label={t('screen.editor.inputs.remove', { name })} onClick={() => setInput(name, undefined)}>
              <Icons.X size={14} />
            </IconButton>
          )
        }
      />
    );
  }
  const title =
    found && node.name.trim() !== found.node.title ? `${found.plugin.name} · ${found.node.title}` : found?.plugin.name;
  return (
    <>
      <div className="flex flex-col gap-1.5">
        <p className="min-w-0 truncate text-w-sm font-medium text-w-fg-2" title={node.use}>
          {title ?? node.use}
        </p>
        {found?.node.description && <p className="w-hint">{found.node.description}</p>}
        {useNote.warning && <p className="w-hint text-w-amber">{useNote.warning}</p>}
        {useNote.error && <p className="w-field-error">{useNote.error}</p>}
      </div>
      <Fields.ProfileField
        catalog={catalog}
        plugin={found?.plugin}
        type={found?.node.profile}
        value={node.profile}
        note={note('profile')}
        onChange={(profile) => update({ ...node, profile })}
      />
      {found ? (
        <fieldset className="flex flex-col gap-3">
          <legend className="w-label mb-1.5">{t('screen.editor.inputs')}</legend>
          {names.length === 0 ? <p className="w-hint">{t('schema.noInput')}</p> : null}
          {names.filter((name) => required.includes(name)).map(renderField)}
          {optional.length ? (
            <details open={showOptional} className="rounded-md border border-w-line px-3 py-2">
              <summary className="cursor-pointer text-w-fg-2 hover:text-w-fg">
                {t('screen.editor.inputs.optional', { count: optional.length })}
                <span className="w-hint mt-1 block">
                  {optional.map((name) => json.inputTitle(input, name)).join(' · ')}
                </span>
              </summary>
              <div className="mt-3 flex flex-col gap-3">{optional.map(renderField)}</div>
            </details>
          ) : null}
        </fieldset>
      ) : null}
      {found && extra.map(renderField)}
      <PauseAfter node={node} update={update} />
    </>
  );
}

const RIGHT_KINDS = ['text', 'number', 'boolean', 'json'] as const;

function ConditionFields({ node, variables, update, note }: FieldsProps<Api.ConditionNode>) {
  const t = useT();
  const [kind, setKind] = useState<(typeof RIGHT_KINDS)[number]>(() => {
    if (typeof node.right === 'boolean') return 'boolean';
    if (typeof node.right === 'number') return 'number';
    if (node.right === undefined || typeof node.right === 'string') return 'text';
    return 'json';
  });
  const chooseLeft = (left: string) => {
    // Previously entered comparison values are retained as-is, while new properties are filled only in empty
    // fields according to the specified format.
    if (node.right === '' && kind === 'text' && left !== node.left) {
      const type = variables.sources.flatMap((source) => source.options).find((option) => option.ref === left)?.type;
      if (type === 'boolean' && (node.op === 'eq' || node.op === 'ne')) {
        setKind('boolean');
        update({ ...node, left, right: true });
        return;
      }
      if (type === 'number' || type === 'integer') setKind('number');
    }
    update({ ...node, left });
  };

  const rightNote = note('right');
  const label = t('screen.editor.right');
  const setRight = (right: Api.JsonValue) => update({ ...node, right });
  function changeKind(next: typeof kind) {
    setKind(next);
    if (next === 'boolean') return setRight(node.right !== false && node.right !== 'false');
    const text = json.displayValue(node.right);
    if (next === 'text') return setRight(text);
    const parsed = readFieldText(next, text);
    if (parsed.ok && parsed.value !== undefined) setRight(parsed.value);
  }
  function changeOp(op: Api.ConditionOp) {
    if (EMPTY_OPS.includes(op)) return update({ ...node, op, right: undefined });
    if (node.right === undefined) setKind('text');
    update({ ...node, op, right: node.right === undefined ? '' : node.right });
  }

  return (
    <>
      <RefChoiceField
        label={t('screen.editor.left')}
        value={node.left}
        onChange={chooseLeft}
        {...variables}
        hint={t('screen.editor.value.leftHint')}
        note={note('left')}
      />
      <EnumSelect
        label={t('screen.editor.op')}
        value={node.op}
        values={CONDITION_OPS}
        display={(op) => t(`condition.${op}`)}
        onChange={changeOp}
      />
      {!EMPTY_OPS.includes(node.op) && (
        <>
          <EnumSelect
            label={t('screen.editor.right.kind')}
            value={kind}
            values={RIGHT_KINDS}
            display={(key) => t(`form.${key}`)}
            onChange={changeKind}
          />
          {kind === 'boolean' ? (
            <EnumSelect
              label={label}
              value={node.right ? 'true' : 'false'}
              values={['true', 'false']}
              {...Fields.feedback(rightNote)}
              display={(key) => t(`form.${key}`)}
              onChange={(value) => setRight(value === 'true')}
            />
          ) : (
            <Fields.ValueControl
              label={label}
              kind={kind === 'text' ? 'string' : kind}
              rows={2}
              required={kind !== 'text'}
              value={kind === 'number' && node.right === '' ? undefined : node.right}
              note={rightNote}
              hint={kind !== 'number' && t('screen.editor.rightHint')}
              onChange={(right) => setRight(right === undefined ? '' : right)}
            />
          )}
        </>
      )}
    </>
  );
}

function UserInputFields({ node, update, note, variables }: FieldsProps<Api.UserInputNode>) {
  const t = useT();
  const { options } = node;
  return (
    <>
      <PromptField
        plain
        label={t('input.question')}
        prompt={node.question}
        {...variables}
        note={note('question')}
        onChange={(question) => update({ ...node, question })}
      />
      <EnumSelect
        label={t('input.mode')}
        values={['text', 'choice']}
        value={options ? 'choice' : 'text'}
        display={(mode) => t(`input.${mode}`)}
        onChange={(mode) => update({ ...node, initial: undefined, options: mode === 'choice' ? ['', ''] : undefined })}
      />
      {options ? (
        <div className="grid gap-2">
          {options.map((value, index) => (
            <div className="flex items-center gap-1.5" key={index}>
              <Input
                className="min-w-0 flex-1"
                label={t('input.option', { number: index + 1 })}
                placeholder={t('input.option', { number: index + 1 })}
                hideLabel
                value={value}
                onChange={(e) => update({ ...node, options: options.with(index, e.target.value) })}
              />
              <IconButton
                disabled={options.length === 1}
                label={t('input.remove', { number: index + 1 })}
                onClick={() => update({ ...node, options: options.toSpliced(index, 1) })}
              >
                <Icons.Trash2 size={14} />
              </IconButton>
            </div>
          ))}
          <Button onClick={() => update({ ...node, options: [...options, ''] })}>
            <Icons.Plus size={14} />
            {t('input.add')}
          </Button>
        </div>
      ) : (
        <PromptField
          plain
          label={t('input.initial')}
          {...variables}
          prompt={node.initial ?? ''}
          note={note('initial')}
          onChange={(initial) => update({ ...node, initial: initial || undefined })}
        />
      )}
    </>
  );
}

function EndFields({ node, update, note, variables }: FieldsProps<Api.EndNode>) {
  const t = useT();
  return (
    <>
      <EnumSelect
        label={t('end.outcome')}
        values={['done', 'failed']}
        value={node.outcome}
        display={(value) => t(`outcome.${value}`)}
        onChange={(outcome) => update({ ...node, outcome })}
        {...Fields.feedback(note('outcome'))}
      />
      <PromptField
        plain
        label={t('end.memo')}
        {...variables}
        prompt={node.memo ?? ''}
        note={note('memo')}
        onChange={(memo) => update({ ...node, memo: memo || undefined })}
      />
    </>
  );
}

function SwitchFields({ node, update, note, variables }: FieldsProps<Api.SwitchNode>) {
  const t = useT();
  const source = variables.sources.flatMap((source) => source.options).find((option) => option.ref === node.left);
  const suggestions =
    source?.values?.filter((value) => String(value).trim() && !node.cases.some((entry) => entry.value === value)) ?? [];
  function add(values: (string | number)[]) {
    const cases = node.cases.slice();
    for (const value of new Set(values)) {
      const blank = cases.findIndex(
        (entry) =>
          entry.value === '' &&
          !variables.definition.edges.some((edge) => edge.from === node.id && edge.when === entry.id),
      );
      if (value !== '' && blank >= 0) cases[blank] = { ...cases[blank]!, value };
      else
        cases.push({
          id: nextId(
            cases.map((entry) => entry.id),
            'case',
          ),
          value,
        });
    }
    update({ ...node, cases });
  }
  return (
    <>
      <RefChoiceField
        label={t('screen.editor.left')}
        {...variables}
        value={node.left}
        onChange={(left) => update({ ...node, left })}
        note={note('left')}
      />
      <div className="grid gap-2">
        <div className="flex items-center justify-between gap-1">
          <span className="w-label">{t('switch.cases')}</span>
          {suggestions.length > 0 && (
            <Button variant="quiet" onClick={() => add(suggestions)}>
              <Icons.ListPlus size={14} />
              {t('switch.suggest')}
            </Button>
          )}
        </div>
        {node.cases.map((entry, index) => (
          <CaseRow
            key={entry.id}
            number={index + 1}
            value={entry.value}
            onChange={(value) => update({ ...node, cases: node.cases.with(index, { ...entry, value }) })}
            onRemove={
              node.cases.length > 1 ? () => update({ ...node, cases: node.cases.toSpliced(index, 1) }) : undefined
            }
          />
        ))}
        <Button onClick={() => add([''])}>
          <Icons.Plus size={14} />
          {t('switch.add')}
        </Button>
        <p className="w-hint">{t('switch.hint')}</p>
      </div>
    </>
  );
}

function CaseRow({
  number,
  value,
  onChange,
  onRemove,
}: {
  number: number;
  value: string | number;
  onChange(value: string | number): void;
  onRemove?: () => void;
}) {
  const t = useT();
  const [numericDraft, setNumeric] = useState(typeof value === 'number');
  const numeric = typeof value === 'number' || (value === '' && numericDraft);
  return (
    <div className="flex items-start gap-1.5">
      <EnumSelect
        className="w-22 shrink-0"
        hideLabel
        label={t('switch.kind', { number })}
        values={['text', 'number']}
        value={numeric ? 'number' : 'text'}
        display={(kind) => t(`form.${kind}`)}
        onChange={(kind) => {
          setNumeric(kind === 'number');
          if (kind === 'text') onChange(String(value));
          else onChange(String(value).trim() && Number.isFinite(Number(value)) ? Number(value) : '');
        }}
      />
      <div className="min-w-0 flex-1">
        {numeric ? (
          <Fields.ValueControl
            kind="number"
            label={t('switch.case', { number })}
            hideLabel
            required
            value={value === '' ? undefined : value}
            onChange={(next) => onChange(typeof next === 'number' ? next : '')}
          />
        ) : (
          <Input
            hideLabel
            label={t('switch.case', { number })}
            value={value}
            placeholder={t('switch.case', { number })}
            onChange={(e) => onChange(e.target.value)}
          />
        )}
      </div>
      <IconButton label={t('switch.remove', { number })} disabled={!onRemove} onClick={onRemove}>
        <Icons.Trash2 size={14} />
      </IconButton>
    </div>
  );
}
