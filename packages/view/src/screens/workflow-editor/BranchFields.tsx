import { useState } from 'react';
import { WorkflowGraph, CONDITION_OPS, EMPTY_OPS, type BranchCase, type SwitchNode } from '@yes-chef/workflow';
import { useT } from '../../i18n';
import { Button, EnumSelect, IconButton, Icons } from '../../ui';
import { readFieldText } from '../../forms/schema';
import { displayValue } from '../../json';
import { connectionTargets, setNext } from '../../workflow';
import { Choice, ValueControl, type PanelProps, type FieldNote } from './fields';
import { RefChoiceField, type Variables } from './ValueField';
import { nextId, omitUndefined } from './ops';

type Props = {
  node: SwitchNode;
  variables: Variables;
  update(node: SwitchNode): void;
  note(field: string): FieldNote;
  onChange: PanelProps['onChange'];
};

export function resultOptions({ sources }: Variables) {
  return sources.filter((s) => s.id !== '$').flatMap((s) => s.options.map(({ ref, label }) => ({ id: ref, label })));
}

export function BranchFields({ node, variables, note, update, onChange }: Props) {
  const t = useT();
  const { definition, sources } = variables;
  const graph = new WorkflowGraph(definition);
  const { id, left, cases } = node;
  const targets = connectionTargets(graph, id);
  const options = sources.flatMap((s) => s.options);
  const source = options.find((o) => o.ref === left);
  function choose(left: string) {
    const boolean = options.find((o) => o.ref === left)?.type === 'boolean';
    const first = cases[0];
    const fill = boolean && first?.value === '' && (!first.op || first.op === 'eq' || first.op === 'ne');
    update({ ...node, left, cases: fill ? cases.with(0, { ...first, value: true }) : cases });
  }
  const suggested = source?.values?.filter((value) => String(value).trim() && !cases.some((c) => c.value === value));
  const edgeFor = (when: string) => graph.route(id, when);
  function add(values: (string | number)[]) {
    const next = cases.slice();
    for (const value of new Set(values)) {
      const blank = next.find((c) => c.value === '' && !edgeFor(c.id));
      if (blank && value !== '') next[next.indexOf(blank)] = { ...blank, value };
      else
        next.push({
          id: nextId(
            next.map((c) => c.id),
            'case',
          ),
          value,
        });
    }
    update({ ...node, cases: next });
  }
  function destination(when: string, label: string) {
    const edge = edgeFor(when);
    const connect = (to: string) =>
      onChange((current) => {
        const result = setNext(current, { from: id, to: to || null, when });
        return 'definition' in result ? result.definition : current;
      });
    return (
      <Choice label={label} options={targets} value={edge?.to} placeholder={t('switch.connect')} onChange={connect} />
    );
  }
  return (
    <>
      <RefChoiceField
        label={t('screen.editor.left')}
        {...variables}
        value={left}
        onChange={choose}
        note={note('left')}
      />
      <div className="flex items-center justify-between gap-1">
        <span className="w-label">{t('switch.cases')}</span>
        {!!suggested?.length && (
          <Button variant="quiet" onClick={() => add(suggested)}>
            <Icons.ListPlus size={14} />
            {t('switch.suggest')}
          </Button>
        )}
      </div>
      {cases.map((entry, index) => (
        <div key={entry.id} className="grid gap-2 rounded-w border border-w-line p-3">
          <CaseRow
            key={left}
            suggested={source?.type}
            entry={entry}
            number={index + 1}
            change={(next) => update({ ...node, cases: cases.with(index, next) })}
            remove={cases.length > 1 ? () => update({ ...node, cases: cases.toSpliced(index, 1) }) : undefined}
          />
          {destination(entry.id, t('switch.path', { number: index + 1 }))}
        </div>
      ))}
      <Button onClick={() => add([''])}>
        <Icons.Plus size={14} />
        {t('switch.add')}
      </Button>
      {destination('default', t('switch.default'))}
      <p className="w-hint">{t('switch.hint')}</p>
    </>
  );
}

function CaseRow({
  entry,
  number,
  change,
  remove,
  suggested,
}: {
  entry: BranchCase;
  suggested?: string;
  number: number;
  change(c: BranchCase): void;
  remove?: () => void;
}) {
  const t = useT();
  const { op, value } = entry;
  const kinds = ['text', 'number', 'boolean', 'json'] as const;
  const [kind, setKind] = useState<(typeof kinds)[number]>(
    typeof value === 'number' || (value === '' && (suggested === 'number' || suggested === 'integer'))
      ? 'number'
      : typeof value === 'boolean'
        ? 'boolean'
        : value === undefined || typeof value === 'string'
          ? 'text'
          : 'json',
  );
  const empty = op && EMPTY_OPS.includes(op);
  return (
    <>
      <div className="flex items-center gap-2">
        <EnumSelect
          className="min-w-0 flex-1"
          label={t('screen.editor.op')}
          hideLabel
          values={['strict', ...CONDITION_OPS] as const}
          value={op ?? 'strict'}
          display={(key) => (key === 'strict' ? t('switch.strict') : t(`condition.${key}`))}
          onChange={(key) => {
            const op = key === 'strict' ? undefined : key;
            if (value === undefined) setKind('text');
            change(
              omitUndefined({
                id: entry.id,
                op,
                value: op && EMPTY_OPS.includes(op) ? undefined : value === undefined ? '' : value,
              }),
            );
          }}
        />
        {!empty && (
          <EnumSelect
            className="w-24"
            label={t('switch.kind', { number })}
            hideLabel
            values={kinds}
            value={kind}
            display={(key) => t(`form.${key}`)}
            onChange={(next) => {
              setKind(next);
              const text = displayValue(value);
              if (next === 'boolean') return change({ ...entry, value: text !== 'false' });
              if (next === 'text') return change({ ...entry, value: text });
              const parsed = readFieldText(next, text);
              change({ ...entry, value: parsed.ok && parsed.value !== undefined ? parsed.value : '' });
            }}
          />
        )}
        <IconButton label={t('switch.remove', { number })} disabled={!remove} onClick={remove}>
          <Icons.Trash2 size={14} />
        </IconButton>
      </div>
      {!empty && (
        <ValueControl
          selectBoolean
          kind={kind === 'text' ? 'string' : kind}
          rows={2}
          required={kind !== 'text'}
          label={t('switch.case', { number })}
          value={kind === 'number' && value === '' ? undefined : value}
          onChange={(value) => change({ ...entry, value: value === undefined ? '' : value })}
        />
      )}
    </>
  );
}
