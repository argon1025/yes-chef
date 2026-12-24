import type { Draft, JsonSchema, JsonValue, RunRecord } from '@yes-chef/core/api';
import { defaultDraft, isFileSchema } from '@yes-chef/workflow';
import { useState } from 'react';
import { ChoiceGroup } from '../../../conversation';
import { useT } from '../../../i18n';
import { displayValue, jsonText, parseJsonText, sameJson } from '../../../json';
import { Button, CopyButton, Icons, IconButton, Input, Select, Textarea } from '../../../ui';
import { Dialog } from '../../../ui/Dialog';
import { findSource, nameOf, shortNameOf, type Source } from '../results/source';
import { StepCard, StepField, StepFields } from '../StepCard';
import { FileTile } from '../results/FileTile';
import { useInspect } from '../results/Inspect';
import {
  accepts,
  availableFiles,
  editValue,
  fields,
  itemSchema,
  itemsOf,
  materialize,
  pathName,
  type Destination,
  type Trail,
} from './model';

interface Context {
  task: string;
  runs: RunRecord[];
  sources: Source[];
  write(trail: Trail, next?: Draft): void;
  choose(dest: Destination, opener: HTMLButtonElement): void;
}

interface Editor extends Context {
  edit(dest: Destination): void;
}

export function ResultForm({ root, ...ctx }: Context & { root: Destination }) {
  const t = useT();
  const [edit, setEdit] = useState<Destination>();
  const children = fields(root, ctx.runs);
  const editor = { ...ctx, edit: setEdit };
  return (
    <>
      <StepCard
        kind="output"
        title={t('compose.result')}
        icon={Icons.Send}
        collapsible={false}
        actions={
          <IconButton label={t('compose.json')} onClick={() => setEdit(root)}>
            <Icons.Braces size={14} />
          </IconButton>
        }
      >
        {children.length ? <FieldRows entries={children} ctx={editor} /> : <Field ctx={editor} dest={root} />}
      </StepCard>
      {edit && (
        <RawEditor
          dest={edit}
          runs={ctx.runs}
          close={() => setEdit(undefined)}
          save={(next) => ctx.write(edit.trail, next)}
        />
      )}
    </>
  );
}

function FieldRows({ entries, ctx }: { entries: Destination[]; ctx: Editor }) {
  return (
    <StepFields editable>
      {entries.map((dest) => (
        <Field key={JSON.stringify(dest.trail)} dest={dest} ctx={ctx} />
      ))}
    </StepFields>
  );
}

function Field({ dest, ctx, siblings }: { dest: Destination; ctx: Editor; siblings?: Draft[] }) {
  const inspect = useInspect();
  const item = !!siblings;
  const t = useT();
  const { draft, schema, label, trail } = dest;
  const children = fields(dest, ctx.runs);
  const value = materialize(ctx.runs, draft);
  const source = draft && 'ref' in draft ? findSource(ctx.runs, draft.ref) : undefined;
  const origin =
    source &&
    [source.record.round && t('results.round', { number: source.record.round.number }), source.record.nodeName]
      .filter(Boolean)
      .join(' · ');
  const change = (next: JsonValue | undefined) => ctx.write(trail, next === undefined ? undefined : { value: next });
  const file = isFileSchema(schema);
  const list = schema.type === 'array';
  const canPick = (!item || !file) && ctx.sources.some((s) => accepts(dest, s));
  const min = typeof schema.minItems === 'number' ? schema.minItems : 0;
  const max = typeof schema.maxItems === 'number' ? schema.maxItems : undefined;
  const range =
    min && max !== undefined
      ? min === max
        ? t('compose.exact', { count: max })
        : t('compose.range', { min, max })
      : min
        ? t('compose.min', { count: min })
        : max !== undefined
          ? t('compose.limit', { count: max })
          : null;
  const named = trail.length > 0 && !item;
  const actions = (canPick || (!dest.required && draft)) && (
    <>
      {canPick && (
        <Button
          className="cp-choose"
          variant="quiet"
          aria-label={trail.length ? t('compose.choose', { name: label }) : t('compose.select')}
          onClick={(event) => ctx.choose(dest, event.currentTarget)}
        >
          {t('compose.select')}
          <Icons.ChevronRight size={13} />
        </Button>
      )}
      {!dest.required && draft && (
        <Button
          variant="quiet"
          aria-label={t('compose.remove', { name: pathName(dest) })}
          onClick={() => ctx.write(trail)}
        >
          {t('compose.clear')}
        </Button>
      )}
    </>
  );
  const control = (
    <>
      {typeof schema.description === 'string' && <p className="w-hint">{schema.description}</p>}
      {file ? (
        source?.file ? (
          <FileTile
            task={ctx.task}
            file={source.file}
            name={item ? shortNameOf(source) : nameOf(source)}
            onClick={() => {
              const selected = siblings?.flatMap((entry) => {
                const candidate = 'ref' in entry ? findSource(ctx.runs, entry.ref) : undefined;
                return candidate?.file ? [candidate] : [];
              });
              inspect(source, selected ?? [source]);
            }}
            label={t('results.inspect', { name: nameOf(source) })}
            title={origin || nameOf(source)}
            detail={
              source.record.round && (
                <span className="shrink-0 text-w-sm text-w-fg-3">
                  {t('results.round', { number: source.record.round.number })}
                </span>
              )
            }
          />
        ) : (
          <p className="cp-empty">{t(canPick ? 'compose.unselected' : 'compose.none')}</p>
        )
      ) : list ? (
        <ItemList dest={dest} ctx={ctx} canPick={canPick} />
      ) : children.length ? (
        <>
          <FieldRows entries={children} ctx={ctx} />
          {!draft && children.every((c) => !c.required) && (
            <Button onClick={() => change({})}>{t('compose.emptyObject')}</Button>
          )}
        </>
      ) : (
        <Control label={label} schema={schema} value={value} change={change} edit={() => ctx.edit(dest)} />
      )}
      {source && !file && !list && !children.length && (
        <button type="button" className="cp-origin" title={nameOf(source)} onClick={() => inspect(source)}>
          <span className="truncate">{origin}</span>
          <Icons.ArrowUpRight size={13} />
        </button>
      )}
    </>
  );
  if (!named)
    return (
      <div className="td-field-value">
        {(range || actions) && (
          <div className="cp-field-head">
            {range && <span className="cp-length">{range}</span>}
            {actions && <div className="td-field-actions">{actions}</div>}
          </div>
        )}
        {control}
      </div>
    );
  return (
    <StepField
      label={label}
      hint={
        <>
          {range && <span className="cp-length">{range}</span>}
          {!dest.required && !draft && <span className="cp-length">{t('compose.fieldOptional')}</span>}
        </>
      }
      actions={actions}
    >
      {control}
    </StepField>
  );
}

function emptyItem(schema: JsonSchema): Draft {
  return (
    defaultDraft(schema) ??
    (schema.type === 'array'
      ? { items: [] }
      : schema.type === 'object'
        ? { fields: {} }
        : {
            value:
              schema.type === 'number' || schema.type === 'integer'
                ? 0
                : schema.type === 'boolean'
                  ? false
                  : schema.type === 'string'
                    ? ''
                    : null,
          })
  );
}

function ItemList({ dest, ctx, canPick }: { dest: Destination; ctx: Editor; canPick: boolean }) {
  const t = useT();
  const { trail, schema, draft } = dest;
  const items = itemsOf(draft, ctx.runs);
  const sub = itemSchema(schema);
  const file = isFileSchema(sub);
  const max = typeof schema.maxItems === 'number' ? schema.maxItems : undefined;
  function write(items: Draft[]) {
    ctx.write(trail, { items });
  }
  function move(i: number, to: number) {
    write(items.toSpliced(i, 1).toSpliced(to, 0, items[i]!));
  }
  return (
    <>
      {!!items.length && (
        <ol className={file ? 'cp-gallery cp-chosen' : 'cp-list'}>
          {items.map((entry, i) => {
            const label = dest.label + ' [' + (i + 1) + ']';
            const next = { trail: [...trail, i], label, draft: entry, required: true, schema: sub };
            return (
              <li className="cp-item" key={i}>
                <span className="cp-index">{i + 1}</span>
                <Field dest={next} ctx={ctx} siblings={items} />
                <div className="cp-item-actions">
                  {items.length > 1 && (
                    <>
                      <IconButton disabled={!i} label={t('compose.up', { name: label })} onClick={() => move(i, i - 1)}>
                        {file ? <Icons.ArrowLeft size={14} /> : <Icons.ArrowUp size={14} />}
                      </IconButton>
                      <IconButton
                        disabled={i === items.length - 1}
                        label={t('compose.down', { name: label })}
                        onClick={() => move(i, i + 1)}
                      >
                        {file ? <Icons.ArrowRight size={14} /> : <Icons.ArrowDown size={14} />}
                      </IconButton>
                    </>
                  )}
                  <IconButton label={t('compose.remove', { name: label })} onClick={() => write(items.toSpliced(i, 1))}>
                    <Icons.Trash2 size={14} />
                  </IconButton>
                </div>
              </li>
            );
          })}
        </ol>
      )}
      {file && !items.length && <p className="cp-empty">{t(canPick ? 'compose.unselected' : 'compose.none')}</p>}
      {!file && (max === undefined || items.length < max) && (
        <Button variant="quiet" className="self-start" onClick={() => write([...items, emptyItem(sub)])}>
          <Icons.Plus size={14} />
          {t('compose.addItem', { name: dest.label })}
        </Button>
      )}
      {!draft && !(typeof schema.minItems === 'number' && schema.minItems > 0) && (
        <Button variant="quiet" className="self-start" onClick={() => write([])}>
          {t('compose.emptyList')}
        </Button>
      )}
    </>
  );
}
interface ControlProps {
  label: string;
  schema: JsonSchema;
  value?: JsonValue;
  change(next: JsonValue | undefined): void;
  edit(): void;
}
function Control({ label, schema, value, change, edit }: ControlProps) {
  const t = useT();
  const props = { label, hideLabel: true };
  const values = Array.isArray(schema.enum)
    ? (schema.enum as JsonValue[])
    : Object.hasOwn(schema, 'const')
      ? [schema.const as JsonValue]
      : schema.type === 'boolean'
        ? [true, false]
        : schema.type === 'null'
          ? [null]
          : undefined;
  const name = (v: JsonValue) => (typeof v === 'boolean' ? t(v ? 'form.true' : 'form.false') : displayValue(v));
  if (values && values.length >= 2 && values.length <= 4 && values.every((v) => name(v).trim() && name(v).length <= 18))
    return (
      <ChoiceGroup
        label={label}
        mode="toggle"
        options={values.map(name)}
        selected={(index) => sameJson(values[index], value)}
        choose={(index) => change(sameJson(values[index], value) ? undefined : values[index])}
      />
    );
  if (values)
    return (
      <Select
        {...props}
        value={values.findIndex((v) => sameJson(v, value))}
        onChange={(e) => change(values[Number(e.target.value)])}
      >
        <option value={-1}>{t('compose.unset')}</option>
        {values.map((v, i) => (
          <option key={i} value={i}>
            {name(v)}
          </option>
        ))}
      </Select>
    );
  if (schema.type === 'string')
    return (
      <Textarea
        {...props}
        className="cp-text"
        value={typeof value === 'string' ? value : ''}
        placeholder={t('compose.direct')}
        rows={2}
        onChange={(e) => change(e.target.value)}
      />
    );
  if (schema.type === 'integer' || schema.type === 'number')
    return (
      <Input
        {...props}
        type="number"
        step={schema.type === 'integer' ? 1 : 'any'}
        value={typeof value === 'number' ? value : ''}
        placeholder={t('compose.numberHint')}
        onChange={(e) => change(Number.isFinite(e.target.valueAsNumber) ? e.target.valueAsNumber : undefined)}
      />
    );
  return (
    <button type="button" className="cp-placeholder" onClick={edit}>
      <Icons.Braces size={14} />
      <span className="line-clamp-3 min-w-0 wrap-anywhere">
        {value === undefined ? t('compose.direct') : jsonText(value)}
      </span>
    </button>
  );
}

function RawEditor({
  dest,
  runs,
  close,
  save,
}: {
  dest: Destination;
  runs: RunRecord[];
  close(): void;
  save(next: Draft): void;
}) {
  const t = useT();
  const [raw, edit] = useState(() => jsonText(materialize(runs, dest.draft)));
  const parsed = parseJsonText(raw, { required: true });
  const missingFile = parsed.ok && parsed.value !== undefined && !availableFiles(runs, dest.schema, parsed.value);
  return (
    <Dialog
      open
      title={dest.label}
      onClose={close}
      actions={<CopyButton label={t('task.copyValue', { name: dest.label })} text={raw} />}
      confirm={{
        label: t('results.save'),
        disabled: !parsed.ok || missingFile,
        onClick: () => {
          if (parsed.ok && parsed.value !== undefined && !missingFile) {
            save(editValue(runs, dest.schema, parsed.value, dest.draft));
            close();
          }
        },
      }}
    >
      <Textarea
        className="font-mono"
        rows={14}
        label={t('form.json')}
        hideLabel
        value={raw}
        onChange={(e) => edit(e.target.value)}
        error={missingFile ? t('compose.fileMissing') : !parsed.ok && raw ? t('results.invalid') : undefined}
      />
      <details className="mt-3">
        <summary className="w-label cursor-pointer">{t('compose.output')}</summary>
        <pre className="cp-raw mt-2">{jsonText(dest.schema)}</pre>
      </details>
    </Dialog>
  );
}
