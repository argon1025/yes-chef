import { isObjectSchema, schemaProperties, jsonText, sameJson } from '../../json';
import type { JsonSchema } from '@yes-chef/core/api';
import { useId, useState } from 'react';
import { useT } from '../../i18n';
import { isFileSchema } from '@yes-chef/workflow';
import { OutputField } from './OutputField';
import { Alert, Button } from '../../ui';
import type { FieldNote } from './fields';
import SchemaStructure from './SchemaStructure';

const EMPTY: JsonSchema = { type: 'object', properties: {} };

export interface SchemaEditorProps {
  label: string;
  textLabel: string;
  textHint?: string;
  value: JsonSchema | undefined;
  onChange(value: JsonSchema | undefined): void;
  id?: string;
  note?: FieldNote;
  outputs?: boolean;
  manualDefaults?: boolean;
}

/** Shows an example of the shape. Not used as a value passed to a task or as a default in a schema. */
export function schemaExample(schema: JsonSchema, preferDefaults = false): unknown {
  if (isFileSchema(schema)) return { id: 'file_…', name: 'Cover', path: 'cover.png' };
  if ('const' in schema) return schema.const;
  if (preferDefaults && 'default' in schema) return schema.default;
  if (Array.isArray(schema.enum) && schema.enum.length) return schema.enum[0];
  if (Array.isArray(schema.examples) && schema.examples.length) return schema.examples[0];
  if ('default' in schema) return schema.default;
  if (isObjectSchema(schema))
    return Object.fromEntries(
      schemaProperties(schema).map(([key, child]) => [key, schemaExample(child, preferDefaults)]),
    );
  if (schema.type === 'array') {
    const item = Array.isArray(schema.items) ? schema.items[0] : schema.items;
    return item && typeof item === 'object' ? [schemaExample(item as JsonSchema, preferDefaults)] : [];
  }
  if (schema.type === 'boolean') return true;
  if (schema.type === 'number' || schema.type === 'integer') return schema.minimum ?? 0;
  if (schema.type === 'string') return 'string';
  return null;
}

/**
 * Settings field displays only the format and example. Applies or cancels changes in both structure and JSON in
 * the same window.
 */
export function SchemaEditor({
  label,
  textLabel,
  textHint,
  value,
  onChange,
  id,
  outputs = false,
  manualDefaults = false,
  note = {},
}: SchemaEditorProps) {
  const t = useT();
  const name = useId();
  const feedback = useId();
  const [editing, setEditing] = useState(false);
  const [previous, setPrevious] = useState<JsonSchema>();
  const schema = value ?? previous ?? EMPTY;
  const structured = !!value || editing;
  const select = (next?: JsonSchema) => {
    if (value) setPrevious(value);
    onChange(next);
  };
  const option = isObjectSchema(schema)
    ? t('screen.editor.schemaEdit.object')
    : schema.type === 'array'
      ? t('screen.editor.schemaEdit.array')
      : 'JSON Schema';
  return (
    <fieldset
      className="flex min-w-0 flex-col gap-2"
      aria-invalid={!!note.error}
      aria-describedby={note.warning || note.error ? feedback : undefined}
    >
      <legend className="w-label mb-1.5">{label}</legend>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
        <label className="flex cursor-pointer items-center gap-1.5">
          <input
            type="radio"
            className="accent-w-blue"
            name={name}
            checked={!structured}
            id={!structured ? (id ?? note.id) : undefined}
            onChange={() => select()}
          />
          {textLabel}
        </label>
        <label className="flex cursor-pointer items-center gap-1.5">
          <input
            type="radio"
            className="accent-w-blue"
            name={name}
            checked={structured}
            id={structured ? (id ?? note.id) : undefined}
            onChange={() => (previous ? onChange(previous) : setEditing(true))}
          />
          {option}
        </label>
        {value ? (
          <Button className="ml-auto" onClick={() => setEditing(true)}>
            {t('screen.editor.schemaEdit.structure')}
          </Button>
        ) : null}
      </div>
      {outputs && (!value || isObjectSchema(value)) && !isFileSchema(value) && (
        <OutputField schema={value ?? EMPTY} onChange={onChange} />
      )}
      {value ? (
        <figure className="min-w-0 rounded-w border border-w-line bg-w-sunken px-3 py-2">
          <figcaption className="w-hint mb-1">
            {manualDefaults ? t('start.itemExample') : t('screen.editor.schemaEdit.example', { label })}
          </figcaption>
          <pre className="w-scroll w-mono max-h-44 overflow-auto text-w-sm break-words whitespace-pre-wrap text-w-fg-2">
            {jsonText(schemaExample(value, manualDefaults))}
          </pre>
        </figure>
      ) : textHint ? (
        <p className="w-hint">{textHint}</p>
      ) : null}
      {note.warning || note.error ? (
        <div id={feedback}>
          {note.warning ? <p className="w-hint text-w-amber">{note.warning}</p> : null}
          {note.error ? <Alert>{note.error}</Alert> : null}
        </div>
      ) : null}
      {editing ? (
        <SchemaStructure
          label={label}
          value={schema}
          isNew={!value}
          outputs={outputs}
          manualDefaults={manualDefaults}
          onCancel={() => setEditing(false)}
          onApply={(next) => {
            setEditing(false);
            if (!sameJson(value, next)) onChange(next);
          }}
        />
      ) : null}
    </fieldset>
  );
}
