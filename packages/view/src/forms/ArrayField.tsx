import { type ReactNode, useId, useRef, useLayoutEffect } from 'react';
import { useT } from '../i18n';
import { Alert, Button, IconButton, Input, MarkdownField, Select, Textarea, Icons } from '../ui';
import { readItems, type ArrayItems } from './schema';

/**
 * Distinguishes between undefined (no value) and empty array ([]). Maintains input even if the number of items or
 * JSON is incomplete.
 */
export function ArrayField({
  label,
  labelAction,
  items,
  rows,
  onChange,
  renderPreview,
  hideLabel = false,
  hint,
  error,
  disabled,
  id,
}: {
  label: string;
  labelAction?: ReactNode;
  items: ArrayItems;
  rows: string[] | undefined;
  onChange(rows: string[] | undefined): void;
  renderPreview?(text: string): ReactNode;
  hideLabel?: boolean;
  hint?: ReactNode;
  disabled?: boolean;
  id?: string;
  error?: ReactNode;
}) {
  const t = useT();
  const base = useId();
  const focus = useRef<string | null>(null);
  useLayoutEffect(() => {
    if (focus.current) document.getElementById(focus.current)?.focus();
    focus.current = null;
  });
  const list = rows ?? [];
  const read = readItems(items, list);
  const choices = items.type === 'boolean' ? ['true', 'false'] : items.options;
  return (
    <fieldset
      disabled={disabled}
      id={id}
      aria-describedby={hint ? base + '-hint' : undefined}
      className="flex min-w-0 flex-col gap-2"
    >
      <legend className={hideLabel || labelAction ? 'sr-only' : 'w-label mb-1.5'}>{label}</legend>
      {labelAction && (
        <div className="flex flex-wrap items-center justify-between gap-x-2">
          <span className="w-label">{label}</span>
          {labelAction}
        </div>
      )}
      {list.map((text, i) => {
        const common = {
          id: base + i,
          label: t('array.item', { label, n: i + 1 }),
          hideLabel: true,
          className: 'min-w-0 flex-1',
          value: text,
          error: !read.ok && read.index === i ? t(`field.problem.${read.problem}`) : undefined,
        };
        const change = (v: string) => onChange(list.with(i, v));
        return (
          <div key={i} className="flex items-start gap-1">
            {choices ? (
              <Select {...common} onChange={(e) => change(e.target.value)}>
                <option value="">{t('field.choose')}</option>
                {choices.map((v) => (
                  <option key={v} value={v}>
                    {items.type === 'boolean' ? t(v === 'true' ? 'form.true' : 'form.false') : v}
                  </option>
                ))}
              </Select>
            ) : items.type === 'string' && renderPreview ? (
              <MarkdownField {...common} rows={2} onChange={change} renderPreview={renderPreview} />
            ) : items.type === 'object' || items.type === 'string' ? (
              <Textarea
                {...common}
                rows={items.type === 'object' ? 3 : 1}
                placeholder={items.type === 'object' ? '{"key": "value"}' : undefined}
                onChange={(e) => change(e.target.value)}
              />
            ) : (
              <Input
                {...common}
                inputMode={items.type === 'integer' ? 'numeric' : 'decimal'}
                onChange={(e) => change(e.target.value)}
              />
            )}
            <IconButton
              label={t('array.remove', { label, n: i + 1 })}
              onClick={() => {
                focus.current = base + (list.length === 1 ? 'add' : Math.min(i, list.length - 2));
                onChange(list.filter((_, at) => at !== i));
              }}
            >
              <Icons.X size={14} />
            </IconButton>
          </div>
        );
      })}
      <div className="flex flex-wrap items-center gap-1.5">
        <Button
          id={base + 'add'}
          aria-label={t('array.addFor', { label })}
          onClick={() => {
            focus.current = base + list.length;
            onChange([...list, '']);
          }}
        >
          <Icons.Plus size={13} />
          {t('array.add')}
        </Button>
        {list.length === 0 ? (
          <Button variant="quiet" aria-pressed={!!rows} onClick={() => onChange(rows ? undefined : [])}>
            {t(rows ? 'array.unset' : 'array.empty')}
          </Button>
        ) : null}
      </div>
      {hint ? (
        <p id={base + '-hint'} className="w-hint">
          {hint}
        </p>
      ) : null}
      {error && read.ok ? <Alert>{error}</Alert> : null}
    </fieldset>
  );
}
