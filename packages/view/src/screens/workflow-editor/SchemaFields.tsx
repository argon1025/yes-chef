import type { JsonSchema, JsonValue } from '@yes-chef/core/api';
import { SchemaFieldsEditor, type JsonSchema as EditorSchema } from 'jsonjoy-builder';
import 'jsonjoy-builder/styles.css';
import { Children, Fragment, isValidElement, useRef, useState, type FocusEvent, type ReactNode } from 'react';
import { JsonControl } from '../../forms';
import { schemaField } from '../../forms/schema';
import { useLanguage, useT } from '../../i18n';
import { isRecord, setProperty } from '../../json';
import { Button, Textarea } from '../../ui';
import { fitsKind, valueKind } from './value';
import { schemaLabels } from './schema-labels';
import './schema-structure.css';

interface PropertyEditor {
  schema: JsonSchema;
  schemaKey: string;
  onChange(schema: JsonSchema): void;
}

// JSONJoy passes the type editor inside a fragment to FieldBody. Use that editor's update
// callback so nested fields, renames and undo all edit the same schema.
function ManualFieldBody({ children }: { children: ReactNode }) {
  const t = useT();
  const body =
    isValidElement<{ children: ReactNode }>(children) && children.type === Fragment
      ? children.props.children
      : children;
  const editor = Children.toArray(body).find(
    (child) =>
      isValidElement<PropertyEditor>(child) &&
      isRecord(child.props.schema) &&
      typeof child.props.onChange === 'function',
  );
  if (!isValidElement<PropertyEditor>(editor)) return children;
  const { schema, schemaKey, onChange } = editor.props;
  const { kind, options, label } = schemaField(schemaKey, schema, false);
  if (kind === 'password' || (schema.type === 'object' && schema.default === undefined)) return children;
  const value = schema.default as JsonValue | undefined;
  const name = t('screen.editor.defaultValue');
  const change = (next?: JsonValue) => onChange(setProperty<unknown>(schema, 'default', next));
  const invalid = value !== undefined && !fitsKind(valueKind(schema), schema, value);
  return (
    <>
      {children}
      <div className="w-schema-default" role="group" aria-label={label}>
        {kind === 'string' ? (
          <Textarea
            label={name}
            rows={1}
            style={{ minHeight: 36, fieldSizing: 'content' }}
            placeholder={t('screen.editor.defaultPlaceholder')}
            value={typeof value === 'string' ? value : ''}
            onChange={(event) => change(event.target.value || undefined)}
          />
        ) : (
          <JsonControl
            kind={kind}
            label={name}
            value={value}
            onChange={change}
            options={options}
            selectBoolean
            rows={2}
          />
        )}
        {invalid && (
          <div role="alert" className="w-field-error flex items-center gap-2">
            {t('screen.editor.invalidDefault')}
            <Button variant="quiet" onClick={() => change()}>
              {t('action.delete')}
            </Button>
          </div>
        )}
      </div>
    </>
  );
}

const manualRegistry = { slots: { FieldBody: ManualFieldBody } };

// JSONJoy overwrites existing keys when property names overlap. It rejects changes if the count does not increase
// on addition or decreases upon name editing.
function countProperties(schema: unknown): number {
  if (!schema || typeof schema !== 'object') return 0;
  if (Array.isArray(schema)) return schema.reduce<number>((count, item) => count + countProperties(item), 0);
  const current = schema as JsonSchema;
  let count = 0;
  for (const map of [current.properties, current.patternProperties]) {
    if (map && typeof map === 'object') for (const child of Object.values(map)) count += 1 + countProperties(child);
  }
  for (const child of [current.items, current.additionalProperties, current.anyOf, current.oneOf, current.allOf])
    count += countProperties(child);
  return count;
}

// The JSONJoy property addition button opens a portal, but does not restore focus when the window is closed.
function restoreFocus({ currentTarget, target, relatedTarget }: FocusEvent<HTMLDivElement>) {
  if (
    currentTarget.contains(target) ||
    !(relatedTarget instanceof HTMLElement) ||
    !currentTarget.contains(relatedTarget)
  )
    return;
  const popup = target.closest('[role="dialog"]');
  if (popup?.parentElement !== document.body) return;
  const watch = new MutationObserver(() => {
    if (popup.isConnected) return;
    watch.disconnect();
    requestAnimationFrame(() => {
      if (document.activeElement === document.body) relatedTarget.focus();
    });
  });
  watch.observe(document.body, { childList: true });
}

/** Loads only the libraries required for visual editing. Popup and JSON draft are managed at the upper level. */
export default function SchemaFields({
  value: current,
  onChange: change,
  manualDefaults,
}: {
  value: JsonSchema;
  onChange(next: JsonSchema): void;
  manualDefaults?: boolean;
}) {
  const t = useT();
  const language = useLanguage();
  const [duplicateAt, setDuplicateAt] = useState<JsonSchema>();
  const editing = useRef<'add' | 'inline' | null>(null);
  const resetEdit = () => {
    editing.current = null;
  };
  const startInline = (event: { target: EventTarget }) => {
    if (event.target instanceof HTMLInputElement) editing.current = 'inline';
  };
  const updateFields = (next: EditorSchema) => {
    if (typeof next === 'boolean') return;
    if (editing.current) {
      const expected = countProperties(current) + (editing.current === 'add' ? 1 : 0);
      if (countProperties(next) < expected) {
        setDuplicateAt(current);
        return;
      }
    }
    setDuplicateAt(undefined);
    // Since the library removes constraints and returns undefined, it only retains properties that remain in the
    // JSON.
    change(JSON.parse(JSON.stringify(next)) as JsonSchema);
  };
  return (
    <div>
      <p className="w-hint mb-3">
        {t(manualDefaults ? 'screen.editor.schemaEdit.manualHint' : 'screen.editor.schemaEdit.expandHint')}
      </p>
      {duplicateAt === current ? (
        <p role="alert" className="w-field-error mb-3">
          {t('screen.editor.schemaEdit.duplicate')}
        </p>
      ) : null}
      <div
        onSubmitCapture={() => {
          editing.current = 'add';
        }}
        onSubmit={resetEdit}
        onFocusCapture={restoreFocus}
        onBlurCapture={startInline}
        onBlur={resetEdit}
        onKeyDownCapture={startInline}
        onKeyDown={resetEdit}
      >
        <SchemaFieldsEditor
          registry={manualDefaults ? manualRegistry : undefined}
          value={current as EditorSchema}
          className="w-schema-structure"
          onChange={updateFields}
          messages={schemaLabels[language]}
        />
      </div>
    </div>
  );
}
