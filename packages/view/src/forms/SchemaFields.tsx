import { own, setProperty, sameJson } from '../json';
import type { Diagnostic, JsonObject, JsonSchema, JsonValue } from '@yes-chef/core/api';
import { useId, useMemo, useState, type ReactNode } from 'react';
import { useT } from '../i18n';
import { Alert, Input, MarkdownField, Select, Switch, Textarea } from '../ui';
import { ArrayField } from './ArrayField';
import { ProblemContext, useProblem, useProblems } from './problems';
import { needsDraft, canEditItems, draftOf, readDraft, schemaFields, type Control, type Draft } from './schema';

export interface SchemaFieldsProps {
  schema: JsonSchema;
  value: JsonObject;
  onChange(next: JsonObject): void;
  secrets?: readonly string[];
  issues?: readonly Diagnostic[];
  submitted?: JsonObject;
  disabled?: boolean;
  idPrefix?: string;
  onProblemChange?(hasProblem: boolean): void;
}

export function SchemaFields({
  schema,
  value,
  onChange,
  secrets,
  issues,
  submitted,
  disabled,
  idPrefix,
  onProblemChange,
}: SchemaFieldsProps) {
  const t = useT();
  const base = useId();
  const fields = useMemo(() => schemaFields(schema), [schema]);
  const { report, count } = useProblems();
  useProblem(count > 0, onProblemChange);
  const errors = new Map<string, string[]>();
  const general = [];
  for (const issue of issues ?? []) {
    const path = issue.params?.path;
    const field = Array.isArray(path) && fields.find(({ name }) => name === path[0]);
    if (!field) {
      general.push(t(issue));
      continue;
    }
    const { name, label } = field;
    if (submitted && !sameJson(own(submitted, name), own(value, name))) continue;
    const text = t(issue, path.length === 1 ? { path: label } : undefined);
    errors.set(name, [...(errors.get(name) ?? []), text]);
  }
  if (!fields.length && !general.length) return null;
  return (
    <ProblemContext value={report}>
      <div className="flex flex-col gap-3.5">
        {fields.map(({ name, ...field }) => {
          const current = own(value, name);
          const saved = secrets?.includes(name);
          const error = errors.get(name)?.join(' ');
          const missing = field.required && current === undefined && !saved;
          return (
            <JsonControl
              key={name}
              {...field}
              id={`${idPrefix ?? base}-${name}`}
              label={field.required ? t('field.required', { label: field.label }) : field.label}
              value={current}
              onChange={(next) => onChange(setProperty(value, name, next))}
              disabled={disabled}
              error={missing && error ? <span className="sr-only">{error}</span> : error}
              secretSaved={saved}
              selectBoolean={field.required}
            />
          );
        })}
        {general.length ? <Alert>{general.join(' ')}</Alert> : null}
      </div>
    </ProblemContext>
  );
}

interface Props extends Control {
  label: string;
  labelAction?: ReactNode;
  id?: string;
  hint?: ReactNode;
  disabled?: boolean;
  required?: boolean;
  hideLabel?: boolean;
  selectBoolean?: boolean;
  secretSaved?: boolean;
  error?: ReactNode;
  rows?: number;
}

type Value = JsonValue | undefined;
interface JsonControlProps extends Props {
  value: Value;
  onChange(value: Value): void;
  onProblemChange?(invalid: boolean): void;
  emptyError?: string;
}

// Even after changing and reverting the schema, it does not restore the previous malformed draft.
export function JsonControl(props: JsonControlProps) {
  const field = props.items && !canEditItems(props.items, props.value) ? { ...props, items: undefined } : props;
  return <FieldEditor key={field.items ? JSON.stringify(field.items) : field.kind} {...field} />;
}

function FieldEditor({ value, onChange, onProblemChange, emptyError, ...field }: JsonControlProps) {
  const t = useT();
  const [draft, setDraft] = useState<{ value: Value; raw: Draft }>();
  const editing = draft && sameJson(draft.value, value);
  const raw = editing ? draft.raw : draftOf(field, value);
  const read = (raw: Draft) => readDraft(field, raw, !!emptyError);
  const parsed = editing || emptyError ? read(raw) : undefined;
  const problem = parsed && !parsed.ok ? parsed.problem : undefined;
  useProblem(!!problem, onProblemChange);
  const change = (raw: Draft) => {
    const parsed = read(raw);
    const next = parsed.ok ? parsed.value : value;
    if (field.items || needsDraft(field.kind)) setDraft({ value: next, raw });
    if (!sameJson(next, value)) onChange(next);
  };
  const error = problem
    ? problem.code === 'required' && emptyError
      ? emptyError
      : t(`field.problem.${problem.code}`, problem.code === 'json' ? { detail: problem.detail } : undefined)
    : field.error;
  return <DraftControl {...field} value={raw} error={error} onChange={change} />;
}

interface DraftProps extends Props {
  value: Draft;
  renderPreview?(text: string): ReactNode;
  onChange(value: Draft): void;
}

export function DraftControl({
  kind,
  options = [],
  items,
  value,
  onChange,
  renderPreview,
  secretSaved,
  selectBoolean,
  rows,
  error,
  ...common
}: DraftProps) {
  const t = useT();
  if (items)
    return (
      <ArrayField
        {...common}
        renderPreview={renderPreview}
        error={error}
        items={items}
        rows={Array.isArray(value) ? value : undefined}
        onChange={onChange}
      />
    );
  const boolean = kind === 'boolean';
  if (boolean && !selectBoolean) return <Switch {...common} checked={value === true} onChange={onChange} />;
  const input = {
    ...common,
    error,
    value: String(value ?? ''),
    onChange: ({ target }: { target: { value: string } }) => onChange(target.value),
  };
  if (boolean || kind === 'enum')
    return (
      <Select
        {...input}
        onChange={(e) => {
          const next = e.target.value;
          onChange(boolean ? (next === '' ? undefined : next === 'true') : next);
        }}
      >
        <option value="">{t(common.required ? 'field.choose' : 'field.none')}</option>
        {(boolean ? [true, false] : options).map((v, i) => (
          <option key={i} value={boolean ? String(v) : String(i)}>
            {boolean ? t(v ? 'form.true' : 'form.false') : String(v)}
          </option>
        ))}
      </Select>
    );
  if (kind === 'json' || kind === 'array')
    return (
      <Textarea
        {...input}
        rows={rows ?? (common.hideLabel ? 3 : 4)}
        spellCheck={false}
        style={{ fontFamily: 'var(--font-w-mono)' }}
      />
    );
  if (kind === 'password')
    return (
      <Input
        {...input}
        type="password"
        autoComplete="new-password"
        spellCheck={false}
        placeholder={secretSaved ? t('plugin.fields.secretSaved') : undefined}
      />
    );
  if (kind === 'number' || kind === 'integer')
    return <Input {...input} inputMode={kind === 'number' ? 'decimal' : 'numeric'} autoComplete="off" />;
  if (renderPreview)
    return <MarkdownField {...input} rows={rows ?? 3} onChange={onChange} renderPreview={renderPreview} />;
  return <Input {...input} />;
}
