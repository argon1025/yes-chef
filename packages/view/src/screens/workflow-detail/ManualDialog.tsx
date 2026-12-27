import { own, setProperty, jsonText, sameJson } from '../../json';
import type { JsonSchema, TriggerDefinition } from '@yes-chef/core/api';
import { useId, useMemo, useState, type FormEvent } from 'react';
import { useCreateTask } from '../../api';
import { errorText, useT } from '../../i18n';
import { Alert, Icons, Switch, Textarea } from '../../ui';
import { Dialog } from '../../ui/Dialog';
import { renderMarkdownPreview } from '../../ui/MarkdownText';
import {
  WHOLE_INPUT,
  initialDraft,
  inputForm,
  readInput,
  type FormField,
  type FieldValues,
  type InputProblem,
} from './input-form';
import { AttachmentInput } from '../../conversation';
import { DraftControl } from '../../forms';

interface ManualDialogProps {
  workflowId: string;
  title: string;
  /** Direct trigger with no list */
  trigger: TriggerDefinition;
  /** Input schema of the workflow. Defaults to text if not specified */
  schema: JsonSchema | undefined;
  manualText?: string;
  onClose(): void;
}

/**
 * Creates a task from typed input. The fields come from the workflow's input schema. If the workflow engine rejects
 * the input, the dialog stays open and shows the reason.
 */
export function ManualDialog({
  workflowId,
  title: dialogTitle,
  trigger,
  schema,
  manualText,
  onClose,
}: ManualDialogProps) {
  const t = useT();
  const form = useMemo(() => inputForm(schema, manualText), [schema, manualText]);
  const initial = useMemo(() => initialDraft(form), [form]);
  const [draft, setDraft] = useState(initial);
  const [problems, setProblems] = useState<Record<string, InputProblem>>({});
  const create = useCreateTask();
  const [files, setFiles] = useState<File[]>([]);
  const attachmentProps = { files, onFiles: setFiles, disabled: create.isPending };
  const formId = useId();
  const changeText = (text: string) => {
    setProblems({});
    setDraft((old) => ({ ...old, text }));
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const read = readInput(form, draft);
    setProblems(read.ok ? {} : read.problems);
    if (!read.ok) return;
    create.mutate(
      { workflow: workflowId, trigger: trigger.id, input: read.value, files },
      { onSuccess: () => onClose() },
    );
  };

  const problemText = (name: string) => {
    const problem = own(problems, name);
    if (!problem) return undefined;
    return problem.code === 'json'
      ? t('field.problem.json', { detail: problem.detail })
      : t(`field.problem.${problem.code}`);
  };

  function renderField(field: FormField): React.ReactNode {
    const { name } = field;
    const value = own(draft.values, name);
    const onChange = (nextValue: FieldValues[string]) => {
      setProblems((old) => (Object.hasOwn(old, name) ? setProperty(old, name, undefined) : old));
      setDraft((old) => ({ ...old, values: { ...old.values, [name]: nextValue } }));
    };
    if (field.kind !== 'object') {
      const { label, kind, options, items, hint, required } = field;
      const props = { kind, options, items, hint, required, value, onChange };
      const title = label || t('screen.detail.input.text');
      return (
        <DraftControl
          key={name}
          {...props}
          labelAction={
            field.default !== undefined &&
            !sameJson(value, own(initial.values, name)) && (
              <RestoreDefault label={title} restore={() => onChange(own(initial.values, name))} />
            )
          }
          renderPreview={renderMarkdownPreview}
          rows={kind === 'string' ? 1 : undefined}
          label={required ? t('field.required', { label: title }) : title}
          error={problemText(name)}
        />
      );
    }
    return (
      <fieldset
        key={name}
        className="flex min-w-0 flex-col gap-3 rounded-w border border-w-line px-3 py-3"
        aria-label={field.label}
      >
        {field.required ? (
          <legend className="w-label px-1">{field.label}</legend>
        ) : (
          <Switch
            label={t('screen.detail.input.include', { label: field.label })}
            checked={value === true}
            onChange={onChange}
          />
        )}
        {field.hint ? <p className="w-hint">{field.hint}</p> : null}
        {field.required || value === true ? field.children.map(renderField) : null}
      </fieldset>
    );
  }

  const inputError = problemText(WHOLE_INPUT);
  const textDefault = form.kind !== 'fields' && form.initial !== undefined && draft.text !== initial.text && (
    <RestoreDefault label={t('screen.detail.input.text')} restore={() => changeText(initial.text)} />
  );
  return (
    <Dialog
      open
      title={
        <span className="flex items-center gap-2">
          <Icons.Keyboard size={17} className="shrink-0 text-w-fg-2" />
          <span className="truncate">{dialogTitle}</span>
        </span>
      }
      onClose={onClose}
      confirm={{ form: formId, label: t('screen.detail.create'), disabled: create.isPending }}
    >
      <form id={formId} noValidate className="flex min-w-0 flex-col gap-3.5 px-1 py-0.5" onSubmit={submit}>
        {form.kind === 'text' ? (
          <div className="flex flex-col gap-1.5">
            <div className="flex items-center justify-between gap-2">
              <label htmlFor={formId + '-text'} className="w-label">
                {t('screen.detail.input.text')}
              </label>
              {textDefault}
            </div>
            <AttachmentInput
              {...attachmentProps}
              editor={{
                id: formId + '-text',
                renderPreview: renderMarkdownPreview,
                className: 'min-h-36 resize-y',
                value: draft.text,
                placeholder: t('screen.detail.input.placeholder'),
                onChange: changeText,
                'aria-invalid': !!inputError,
                'aria-describedby': inputError ? formId + '-error' : undefined,
              }}
            />
            {inputError && (
              <p id={formId + '-error'} className="w-field-error">
                {inputError}
              </p>
            )}
          </div>
        ) : (
          <AttachmentInput {...attachmentProps}>
            {form.kind === 'fields' ? (
              form.fields.map(renderField)
            ) : (
              <Textarea
                label={t('screen.detail.input.json')}
                labelAction={textDefault}
                hint={t('screen.detail.input.jsonHint')}
                error={inputError}
                rows={8}
                spellCheck={false}
                value={draft.text}
                onChange={(event) => changeText(event.target.value)}
              />
            )}
            {form.kind === 'json' && schema ? (
              <details className="text-w-sm">
                <summary className="cursor-pointer text-w-fg-2">{t('screen.detail.input.schema')}</summary>
                <pre className="w-mono w-scroll mt-1.5 max-h-48 overflow-auto rounded-w border border-w-line bg-w-sunken px-3 py-2">
                  {jsonText(schema)}
                </pre>
              </details>
            ) : null}
          </AttachmentInput>
        )}
        {create.isError ? <Alert>{errorText(t, create.error)}</Alert> : null}
      </form>
    </Dialog>
  );
}

function RestoreDefault({ label, restore }: { label: string; restore(): void }) {
  const t = useT();
  return (
    <button
      type="button"
      className="-my-1 inline-flex h-6 shrink-0 items-center gap-1 rounded-w-sm text-w-sm font-medium text-w-blue hover:underline"
      aria-label={t('screen.detail.input.restoreField', { label })}
      onClick={restore}
    >
      <Icons.RotateCcw size={12} />
      {t('screen.detail.input.restore')}
    </button>
  );
}
