import type { PluginIndex } from '../../plugins/model';
import type { AgentNode, JsonSchema, NodeBinding, WorkflowDefinition } from '@yes-chef/core/api';
import { type ReactNode, useCallback, useId, useRef, useState } from 'react';
import { arrayItems } from '../../forms/schema';
import { useProblem } from '../../forms';
import { isMultiline } from '../../json';
import { referencePart, type ReferencePart } from '../../workflow';
import { ReferenceLabel } from '../../graph/NodeIcon';
import { useT } from '../../i18n';
import { Button, IconButton, Icons } from '../../ui';
import { ChipTextInput, type ChipTextInputHandle } from './ChipTextInput';
import { ValueControl, type FieldNote } from './fields';
import { isKnownRef, type RefSource } from './refs';
import {
  bindingOf,
  enumValues,
  fieldMode,
  partsOf,
  promptOf,
  promptParts,
  slotConflict,
  valueKind,
  type ValuePart,
  type ValueKind,
  type FieldMode,
} from './value';
import { ValuePicker } from './ValuePicker';
import './value-field.css';

export interface Variables {
  definition: WorkflowDefinition;
  sources: readonly RefSource[];
  plugins: PluginIndex;
}

interface Field extends Variables {
  label: string;
  missing?: boolean;
  hint?: ReactNode;
  note?: FieldNote;
}
interface Choice<T> extends Field {
  value: T;
  onChange(value: T): void;
}
interface ValueFieldProps extends Field {
  schema?: JsonSchema;
  action?: ReactNode;
  binding: NodeBinding | undefined;
  onChange(binding: NodeBinding | undefined): void;
}

// Cursor behavior differs depending on whether selected via button or by typing @
function usePicker({ label, sources, plugins }: Field, onPick?: (ref: string) => void, single = false) {
  const t = useT();
  const [open, setOpen] = useState<'button' | 'mention' | null>(null);
  const editor = useRef<ChipTextInputHandle>(null);
  const anchor = useRef<HTMLButtonElement>(null);
  const close = useCallback(() => {
    setOpen(null);
    if (open === 'mention') editor.current?.focus();
    else anchor.current?.focus();
  }, [open]);
  function select(ref: string) {
    if (onPick) {
      close();
      onPick(ref);
    } else {
      setOpen(null);
      editor.current?.insertRef(ref, open === 'mention');
    }
  }
  const button = (
    <div className="relative shrink-0">
      <Button
        ref={anchor}
        aria-label={t(single ? 'screen.editor.value.pickFor' : 'screen.editor.value.insertFor', { name: label })}
        aria-haspopup="dialog"
        aria-expanded={!!open}
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => setOpen(open ? null : 'button')}
      >
        <span aria-hidden="true" className="font-semibold text-w-blue">
          @
        </span>
        {t('screen.editor.value.insert')}
      </Button>
      {open && (
        <ValuePicker
          plugins={plugins}
          className="absolute top-full right-0 z-50 mt-1.5"
          sources={sources}
          ignore={anchor}
          onClose={close}
          onPick={select}
        />
      )}
    </div>
  );
  return { button, editor, mention: () => setOpen('mention') };
}

function useChips({ definition, sources, hint, note }: Field, parts: ValuePart[], conflict = false) {
  const t = useT();
  const id = useId();
  const reference = (ref: string): ReferencePart =>
    ref.trim() ? referencePart(definition, ref, t) : { kind: 'chip', label: t('screen.editor.value.emptyRef') };
  const label = (ref: string) => reference(ref).label;
  const problem = (ref: string) => !isKnownRef(sources, ref);
  const problemTitle = t('screen.editor.value.unknownChip');
  const unknown = new Set(parts.flatMap((p) => (p.kind === 'ref' && problem(p.ref) ? [label(p.ref)] : [])));
  // The displayed message and screen reader message are derived from the same list
  const messages = [
    { text: hint, style: 'w-hint' },
    {
      text: unknown.size ? t('screen.editor.value.unknown', { values: [...unknown].join(', ') }) : null,
      style: 'w-hint text-w-amber',
    },
    { text: note?.warning, style: 'vf-warning w-hint text-w-amber' },
    { text: conflict ? t('screen.editor.value.conflict') : null, style: 'w-field-error' },
    { text: note?.error, style: 'w-field-error' },
  ].filter((m) => m.text);
  const noteId = (index: number) => `${id}-note-${index}`;
  const notes = messages.map(({ text, style }, i) => (
    <p id={noteId(i)} key={i} className={style}>
      {text}
    </p>
  ));
  const describedBy = messages.map((_, i) => noteId(i)).join(' ') || undefined;
  const invalid = Boolean(conflict || note?.error);
  function chip(ref: string, key?: number) {
    const bad = problem(ref);
    return (
      <span key={key} className="vf-chip" data-problem={bad ? '' : undefined} title={bad ? problemTitle : undefined}>
        <ReferenceLabel part={reference(ref)} />
      </span>
    );
  }
  return {
    id,
    notes,
    chip,
    label,
    control: { labelledBy: id, describedBy, invalid, reference, chipProblem: problem, problemTitle },
  };
}

type TextProps = Field & {
  parts: ValuePart[];
  onParts(parts: ValuePart[]): void;
  multiline?: 'prompt' | 'text';
  action?: ReactNode;
};
function TextEntry({ parts, onParts, multiline, ...field }: TextProps) {
  const t = useT();
  const [conflict, setConflict] = useState(false);
  useProblem(conflict);
  const { button, editor, mention } = usePicker(field);
  const { control, notes, id } = useChips(field, parts, conflict);
  const input = (
    <ChipTextInput
      {...control}
      ref={editor}
      parts={parts}
      onMention={mention}
      placeholder={t(multiline === 'prompt' ? 'screen.editor.promptPlaceholder' : 'screen.editor.value.placeholder')}
      className={multiline ? 'vf-editor-multiline' : 'min-w-0 flex-1'}
      onChange={(next) => {
        const bad = slotConflict(next);
        setConflict(bad);
        if (!bad) onParts(next);
      }}
    />
  );
  if (!multiline)
    return (
      <BindingLayout {...field} id={id} tools={button} notes={notes}>
        {input}
      </BindingLayout>
    );
  return (
    <fieldset
      id={field.note?.id}
      aria-labelledby={id}
      data-missing={(field.missing && field.note?.warning && !field.note.error) || undefined}
      className="flex min-w-0 flex-col gap-1.5"
    >
      <div className="flex items-end gap-1.5">
        <p id={id} className="w-label min-w-0 flex-1">
          {field.label}
        </p>
        {button}
        {field.action}
      </div>
      {input}
      {notes}
    </fieldset>
  );
}

type LayoutProps = Pick<ValueFieldProps, 'note' | 'label' | 'action' | 'missing'> & {
  id: string;
  tools: ReactNode;
  notes?: ReactNode;
  children: ReactNode;
};
function BindingLayout({ note, id, label, action, tools, notes, children, missing }: LayoutProps) {
  // The field label and border already identify empty required inputs. Retain the full accessible description.
  return (
    <fieldset
      id={notes ? note?.id : undefined}
      data-missing={(missing && note?.warning && !note.error) || undefined}
      className="relative flex flex-col gap-1.5"
    >
      <legend id={id} className="w-label mb-1.5 pr-8">
        {label}
      </legend>
      {action && <div className="absolute top-0 right-0">{action}</div>}
      <div className="flex items-start gap-1.5">
        <div className="flex min-w-0 flex-1 flex-col gap-1.5">{children}</div>
        <div className="flex shrink-0 items-center gap-1">{tools}</div>
      </div>
      {notes}
    </fieldset>
  );
}

export function PromptField({
  prompt,
  onChange,
  plain,
  ...field
}: Field & { plain?: boolean; prompt: AgentNode['prompt']; onChange(prompt: AgentNode['prompt']): void }) {
  return (
    <TextEntry
      {...field}
      multiline={plain ? 'text' : 'prompt'}
      parts={promptParts(prompt)}
      onParts={(next) => onChange(promptOf(next))}
    />
  );
}

export function RefChoiceField({ value, onChange, ...field }: Choice<string>) {
  const t = useT();
  const { button } = usePicker(field, onChange, true);
  const { id, notes, chip, control } = useChips(field, value ? [{ kind: 'ref', ref: value }] : []);
  return (
    <div id={field.note?.id} role="group" aria-labelledby={id} className="flex flex-col gap-1.5">
      <p id={id} className="w-label">
        {field.label}
      </p>
      <div className="flex items-start gap-1.5">
        <div
          id={`${id}-value`}
          className="vf-box"
          aria-describedby={control.describedBy}
          aria-invalid={control.invalid || undefined}
        >
          {value ? chip(value) : <span className="vf-box-empty">{t('screen.editor.value.unpicked')}</span>}
        </div>
        {button}
      </div>
      {notes}
    </div>
  );
}

export function ValueField(props: ValueFieldProps) {
  const { binding, schema, onChange } = props;
  const kind = valueKind(schema);
  const mode = fieldMode(kind, schema, binding);
  // If the original fixed value cannot be losslessly represented, the user must edit in JSON format until they
  // either clear it or select a reference
  const [stickyJson, setStickyJson] = useState(mode === 'json');
  if (mode === 'compose' && !(stickyJson && binding !== undefined))
    return (
      <TextEntry
        {...props}
        multiline={isMultiline(schema) ? 'text' : undefined}
        parts={partsOf(binding) ?? []}
        onParts={(next) => onChange(bindingOf(next))}
      />
    );
  return (
    <BoundValue
      {...props}
      kind={kind}
      mode={stickyJson && binding !== undefined ? 'json' : mode}
      setStickyJson={setStickyJson}
    />
  );
}

type BoundValueProps = ValueFieldProps & { kind: ValueKind; mode: FieldMode; setStickyJson(sticky: boolean): void };
function BoundValue({ binding, schema, onChange, kind, mode, setStickyJson, ...field }: BoundValueProps) {
  const t = useT();
  const json = mode === 'json';
  const replace = (ref?: string) => {
    setStickyJson(false);
    onChange(ref);
  };
  const { button } = usePicker(field, replace);
  const template = mode === 'template';
  const parts = partsOf(binding) ?? [];
  const hint = template ? <ExtraHint hint={field.hint} extra={t('screen.editor.value.templateHint')} /> : field.hint;
  const { id, chip, label, control, notes } = useChips({ ...field, hint }, parts);
  const fixed = t('screen.editor.value.fixed', { name: field.label });
  const value = binding && typeof binding === 'object' && 'value' in binding ? binding.value : undefined;
  let input: ReactNode;
  if (typeof binding === 'string') {
    input = (
      <div className="vf-box" aria-describedby={control.describedBy} aria-invalid={control.invalid || undefined}>
        {chip(binding)}
        <IconButton
          label={t('screen.editor.value.remove', { value: label(binding) })}
          className="vf-box-remove"
          onClick={() => replace()}
        >
          <Icons.X size={12} />
        </IconButton>
      </div>
    );
  } else if (template) {
    input = (
      <div className="vf-box vf-box-readonly" aria-describedby={control.describedBy}>
        <span className="vf-template">
          {parts.map((p, i) => (p.kind === 'text' ? <span key={i}>{p.text}</span> : chip(p.ref, i)))}
        </span>
      </div>
    );
  } else {
    input = (
      <ValueControl
        label={fixed}
        kind={json ? 'json' : kind === 'text' ? 'string' : kind}
        hideLabel
        selectBoolean
        required={json}
        options={enumValues(schema)}
        items={json ? undefined : arrayItems(schema)}
        note={field.note}
        hint={json ? <ExtraHint hint={field.hint} extra={t('screen.editor.value.jsonHint')} /> : field.hint}
        value={json ? (value ?? null) : value}
        onChange={(next) => {
          if (json) setStickyJson(true);
          onChange(next === undefined ? undefined : { value: next });
        }}
      />
    );
  }
  const tools = (
    <>
      {button}
      {(json || template) && (
        <IconButton label={t('screen.editor.value.clear', { name: field.label })} onClick={() => replace()}>
          <Icons.X size={14} />
        </IconButton>
      )}
    </>
  );
  return (
    <BindingLayout {...field} id={id} tools={tools} notes={template || mode === 'pick' ? notes : null}>
      {input}
    </BindingLayout>
  );
}

function ExtraHint({ hint, extra }: { hint?: ReactNode; extra: string }) {
  return (
    <>
      {hint && <span className="block">{hint}</span>}
      <span className="block">{extra}</span>
    </>
  );
}
