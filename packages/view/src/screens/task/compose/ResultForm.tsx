import type { Draft, JsonSchema, JsonValue, RunRecord } from '@yes-chef/core/api';
import { defaultDraft, isFileSchema } from '@yes-chef/workflow';
import { useState } from 'react';
import { useT } from '../../../i18n';
import { displayValue, jsonText, parseJsonText, sameJson } from '../../../json';
import { Button, Icons, IconButton, Input, Select, Textarea } from '../../../ui';
import { Dialog } from '../../../ui/Dialog';
import { findSource, nameOf, type Source } from '../results/source';
import { Thumbnail } from '../results/Preview';
import {
  accepts,
  availableFiles,
  editValue,
  equalTrail,
  fields,
  itemSchema,
  itemsOf,
  materialize,
  pathName,
  ready,
  type Destination,
  type Trail,
} from './model';

interface Context {
  task: string;
  runs: RunRecord[];
  current?: Destination;
  sources: Source[];
  focus(trail: Trail): void;
  write(trail: Trail, next?: Draft): void;
  inspect(source: Source): void;
}

export function ResultForm({ root, ...ctx }: Context & { root: Destination }) {
  const t = useT();
  const [edit, setEdit] = useState<Destination>();
  const children = fields(root, ctx.runs);
  const editor = { ...ctx, edit: setEdit };
  const required = children.filter((child) => child.required);
  const complete = required.filter((child) => ready(child.schema, materialize(ctx.runs, child.draft))).length;
  return (
    <section aria-label={t('compose.result')} className="cp-form cp-scroll w-scroll">
      <div className="cp-sheet">
        <div className="cp-heading">
          <h3>{t('compose.result')}</h3>
          {required.length > 0 && <span>{t('compose.progress', { count: complete, total: required.length })}</span>}
          <span className="mr-auto" />
          {!!children.length && ctx.sources.some((s) => accepts(root, s)) && <Choose ctx={ctx} dest={root} />}
          <Button variant="quiet" onClick={() => setEdit(root)}>
            <Icons.Braces size={14} />
            {t('compose.json')}
          </Button>
        </div>
        {children.length ? (
          children.map((f) => <Field ctx={editor} key={JSON.stringify(f.trail)} dest={f} />)
        ) : (
          <Field ctx={editor} dest={root} />
        )}
      </div>
      {edit && (
        <RawEditor
          dest={edit}
          runs={ctx.runs}
          close={() => setEdit(undefined)}
          save={(next) => ctx.write(edit.trail, next)}
        />
      )}
    </section>
  );
}

interface Editor extends Context {
  edit(dest: Destination): void;
}

function Choose({ ctx, dest, empty = false }: { ctx: Context; dest: Destination; empty?: boolean }) {
  const t = useT();
  const label = t('compose.choose', { name: dest.label });
  return (
    <Button
      className={empty ? 'cp-placeholder' : 'cp-choose'}
      aria-label={label}
      aria-expanded={equalTrail(ctx.current?.trail, dest.trail)}
      onClick={() => ctx.focus(dest.trail)}
    >
      {empty ? <Icons.Plus size={17} /> : <Icons.Layers size={14} />}
      <span className="cp-choice-label">{t('compose.fromRuns')}</span>
      {!empty && <span className="cp-choice-short">{t('compose.shortChoice')}</span>}
    </Button>
  );
}

function Field({ dest, ctx, item }: { dest: Destination; ctx: Editor; item?: boolean }) {
  const t = useT();
  const { draft, schema, label, trail } = dest;
  const children = fields(dest, ctx.runs);
  const current = equalTrail(ctx.current?.trail, trail);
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
  const many = list && isFileSchema(itemSchema(schema));
  const canPick = (!item || !file) && ctx.sources.some((s) => accepts(dest, s));
  const count = list ? itemsOf(draft, ctx.runs).length : 0;
  const Icon = file
    ? Icons.File
    : many
      ? Icons.Files
      : list
        ? Icons.List
        : schema.type === 'string'
          ? Icons.Type
          : Icons.Braces;
  const empty = file ? !source?.file : many && !count;
  const filled = ready(schema, value);
  return (
    <div className="cp-field" data-current={current} data-item={!!item}>
      {(!item || (!file && canPick)) && (
        <div className="cp-field-head">
          {!item && (
            <span className="cp-field-icon" data-filled={filled}>
              {filled ? <Icons.Check size={16} /> : <Icon size={16} />}
            </span>
          )}
          <span className="cp-label" title={label}>
            {label}
            {dest.required && !item && <span aria-hidden="true"> *</span>}
          </span>
          {list && <span className="cp-length">{t('results.count', { count })}</span>}
          {canPick && !empty && <Choose ctx={ctx} dest={dest} />}
          {!item && draft && (
            <IconButton label={t('compose.remove', { name: pathName(dest) })} onClick={() => ctx.write(trail)}>
              <Icons.X />
            </IconButton>
          )}
        </div>
      )}
      {typeof schema.description === 'string' && <p className="w-hint">{schema.description}</p>}
      {file ? (
        source?.file ? (
          <button type="button" className="cp-file-line" onClick={() => ctx.inspect(source)}>
            <span className="cp-thumbnail">
              <Thumbnail task={ctx.task} source={source} />
            </span>
            <span className="grid min-w-0">
              <span className="truncate">{nameOf(source)}</span>
              <span className="truncate text-w-fg-3" title={origin}>
                {origin}
              </span>
            </span>
          </button>
        ) : canPick ? (
          <Choose ctx={ctx} dest={dest} empty />
        ) : (
          <p className="w-hint">{t('compose.none')}</p>
        )
      ) : list ? (
        <ItemList dest={dest} ctx={ctx} canPick={canPick} />
      ) : children.length ? (
        <div className="cp-fields">
          {children.map((f) => (
            <Field key={JSON.stringify(f.trail)} dest={f} ctx={ctx} />
          ))}
          {!draft && children.every((c) => !c.required) && <Button onClick={() => change({})}>{'{}'}</Button>}
        </div>
      ) : (
        <Control label={label} schema={schema} value={value} change={change} edit={() => ctx.edit(dest)} />
      )}
      {source && !file && !list && (
        <button type="button" className="cp-origin" onClick={() => ctx.inspect(source)}>
          <Icons.Link2 size={13} />
          <span className="truncate">
            {origin} · {nameOf(source)}
          </span>
        </button>
      )}
    </div>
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
  const min = typeof schema.minItems === 'number' ? schema.minItems : 0;
  function write(items: Draft[]) {
    ctx.write(trail, { items });
  }
  function move(i: number, to: number) {
    write(items.toSpliced(i, 1).toSpliced(to, 0, items[i]!));
  }
  return (
    <>
      {(min > 0 || max !== undefined) && (
        <span className="w-hint">
          {[min > 0 && t('compose.min', { count: min }), max !== undefined && t('compose.limit', { count: max })]
            .filter(Boolean)
            .join(' · ')}
        </span>
      )}
      {items.map((entry, i) => {
        const label = dest.label + ' [' + (i + 1) + ']';
        const next = { trail: [...trail, i], label, draft: entry, required: true, schema: sub };
        return (
          <div className="cp-item" key={i}>
            <span className="text-w-sm text-w-fg-3">{i + 1}</span>
            <Field dest={next} ctx={ctx} item />
            <div className="flex shrink-0">
              {items.length > 1 && (
                <>
                  <IconButton disabled={!i} label={t('compose.up', { name: label })} onClick={() => move(i, i - 1)}>
                    <Icons.ArrowUp />
                  </IconButton>
                  <IconButton
                    disabled={i === items.length - 1}
                    label={t('compose.down', { name: label })}
                    onClick={() => move(i, i + 1)}
                  >
                    <Icons.ArrowDown />
                  </IconButton>
                </>
              )}
              <IconButton label={t('compose.remove', { name: label })} onClick={() => write(items.toSpliced(i, 1))}>
                <Icons.X />
              </IconButton>
            </div>
          </div>
        );
      })}
      {file &&
        !items.length &&
        (canPick ? <Choose ctx={ctx} dest={dest} empty /> : <p className="w-hint">{t('compose.none')}</p>)}
      {!file && (max === undefined || items.length < max) && (
        <Button variant="quiet" className="self-start" onClick={() => write([...items, emptyItem(sub)])}>
          <Icons.Plus size={14} />
          {t('compose.addItem', { name: dest.label })}
        </Button>
      )}
      {!draft && min === 0 && (
        <Button className="self-start" onClick={() => write([])}>
          {'[]'}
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
            {typeof v === 'boolean' ? t(v ? 'form.true' : 'form.false') : displayValue(v)}
          </option>
        ))}
      </Select>
    );
  if (schema.type === 'string')
    return (
      <Textarea
        {...props}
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
      <Icons.Braces size={15} />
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
