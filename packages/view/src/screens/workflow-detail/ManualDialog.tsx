import { own, setProperty, jsonText } from '../../json';
import type { JsonSchema, TriggerDefinition } from '@yes-chef/core/api';
import { useId, useMemo, useState, type FormEvent } from 'react';
import { useCreateTask } from '../../api';
import { errorText, useT } from '../../i18n';
import { Alert, MarkdownField, Switch, Textarea } from '../../ui';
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
import { useAttachments } from '../../conversation';
import { DraftControl } from '../../forms';
import { triggerTitle } from './triggers';

interface ManualDialogProps {
  workflowId: string;
  /** Direct trigger with no list */
  trigger: TriggerDefinition;
  /** Input schema of the workflow. Defaults to text if not specified */
  schema: JsonSchema | undefined;
  onClose(): void;
}

/**
 * Creates a task from typed input. The fields come from the workflow's input schema. If the workflow engine rejects
 * the input, the dialog stays open and shows the reason.
 */
export function ManualDialog({ workflowId, trigger, schema, onClose }: ManualDialogProps) {
  const t = useT();
  const form = useMemo(() => inputForm(schema), [schema]);
  const [draft, setDraft] = useState(() => initialDraft(form));
  const [problems, setProblems] = useState<Record<string, InputProblem>>({});
  const create = useCreateTask();
  const [files, setFiles] = useState<File[]>([]);
  const attachments = useAttachments(files, setFiles, create.isPending);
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
          renderPreview={renderMarkdownPreview}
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

  return (
    <Dialog
      open
      title={triggerTitle(t, trigger)}
      onClose={onClose}
      confirm={{ form: formId, label: t('screen.detail.create'), disabled: create.isPending }}
    >
      <form id={formId} noValidate className="flex flex-col gap-3.5" onSubmit={submit} onPaste={attachments.onPaste}>
        {form.kind === 'fields' ? (
          form.fields.map(renderField)
        ) : form.kind === 'text' ? (
          <MarkdownField
            renderPreview={renderMarkdownPreview}
            label={t('screen.detail.input.text')}
            hint={t('screen.detail.input.textHint')}
            error={problemText(WHOLE_INPUT)}
            rows={6}
            value={draft.text}
            onChange={changeText}
          />
        ) : (
          <Textarea
            label={t('screen.detail.input.json')}
            hint={t('screen.detail.input.jsonHint')}
            error={problemText(WHOLE_INPUT)}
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
        <div className="relative rounded-w border border-w-line pb-1.5">
          {attachments.tray}
          <div className="flex items-center gap-1.5 px-1.5 pt-1.5 text-[12.5px] text-w-fg-3">
            {attachments.button}
            {t('attachment.hint')}
          </div>
        </div>
        {create.isError ? <Alert>{errorText(t, create.error)}</Alert> : null}
      </form>
    </Dialog>
  );
}
