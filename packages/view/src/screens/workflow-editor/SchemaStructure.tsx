import type { JsonSchema } from '@yes-chef/core/api';
import { lazy, useState } from 'react';
import { isObjectSchema, jsonText, parseJsonText, sameJson } from '../../json';
import { useT } from '../../i18n';
import { Button, RenderGuard, Textarea } from '../../ui';
import { ProblemContext, useProblems } from '../../forms';
import { OutputField } from './OutputField';
import { Dialog } from '../../ui/Dialog';

const SchemaFields = lazy(() => import('./SchemaFields'));

interface Props {
  label: string;
  value: JsonSchema;
  isNew: boolean;
  outputs?: boolean;
  manualDefaults?: boolean;
  onApply(value: JsonSchema): void;
  onCancel(): void;
}

/**
 * Nested properties and constraints are edited on wider screens. The original schema is preserved before
 * application.
 */
export default function SchemaStructure({ label, value, onApply, onCancel, isNew, outputs, manualDefaults }: Props) {
  const t = useT();
  const { report, count } = useProblems();
  const [raw, setRaw] = useState<string | null>(() => (isObjectSchema(value) ? null : jsonText(value)));
  const [{ steps, index }, setHistory] = useState({ steps: [value], index: 0 });
  const current = steps[index]!;
  const move = (next: number) => setHistory({ steps, index: next });

  const parsed = raw === null ? null : parseJsonText(raw, { object: true, required: true });
  const schema = parsed?.ok ? (parsed.value as JsonSchema) : current;
  const error =
    parsed && !parsed.ok ? t(`screen.editor.json.${parsed.problem}`, { detail: parsed.detail ?? '' }) : undefined;
  const change = (next: JsonSchema) => {
    if (sameJson(current, next)) return;
    const updated = [...steps.slice(0, index + 1), next].slice(-30);
    setHistory({ steps: updated, index: updated.length - 1 });
  };
  const switchMode = () => {
    if (raw === null) setRaw(jsonText(current));
    else if (!error && isObjectSchema(schema)) {
      change(schema);
      setRaw(null);
    }
  };
  return (
    <Dialog
      open
      size="lg"
      bodyLayout={raw === null ? 'fit' : undefined}
      title={t('screen.editor.schemaEdit.builder', { label })}
      onClose={onCancel}
      actions={
        <Button
          variant="quiet"
          onClick={switchMode}
          disabled={count > 0 || (raw !== null && (!!error || !isObjectSchema(schema)))}
        >
          {t(raw === null ? 'screen.editor.schemaEdit.json' : 'screen.editor.schemaEdit.back')}
        </Button>
      }
      footer={
        raw === null ? (
          <>
            <Button disabled={!index} onClick={() => move(index - 1)}>
              {t('screen.editor.schemaEdit.undo')}
            </Button>
            <Button disabled={index === steps.length - 1} onClick={() => move(index + 1)}>
              {t('screen.editor.schemaEdit.redo')}
            </Button>
          </>
        ) : (
          <Button disabled={!!error} onClick={() => setRaw(jsonText(schema))}>
            {t('screen.editor.schemaEdit.format')}
          </Button>
        )
      }
      confirm={{
        label: t('action.apply'),
        disabled: count > 0 || !!error || (!isNew && sameJson(schema, value)),
        onClick: () => onApply(schema),
      }}
    >
      {raw !== null ? (
        <Textarea
          label={t('screen.editor.schemaEdit.jsonLabel', { label })}
          value={raw}
          onChange={(event) => setRaw(event.target.value)}
          style={{ fontFamily: 'var(--font-w-mono)', height: 'calc(80vh - 230px)', minHeight: '160px' }}
          autoComplete="off"
          spellCheck={false}
          error={error}
          hint={t('screen.editor.schemaEdit.jsonHint')}
        />
      ) : (
        <RenderGuard message={t('screen.editor.schemaEdit.fallback')}>
          <ProblemContext value={report}>
            <SchemaFields value={current} onChange={change} manualDefaults={manualDefaults} />
          </ProblemContext>
          {outputs && (
            <div className="mt-3">
              <OutputField schema={current} onChange={change} />
            </div>
          )}
        </RenderGuard>
      )}
    </Dialog>
  );
}
