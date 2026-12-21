import type { Draft, RunRecord } from '@yes-chef/core/api';
import { useEffect, useRef, useState } from 'react';
import { useT } from '../../../i18n';
import { displayValue } from '../../../json';
import { Button, IconButton, Icons, Select } from '../../../ui';
import { Thumbnail } from '../results/Preview';
import { nameOf, shortNameOf, type Source } from '../results/source';
import { accepts, itemsOf, pathName, selection, type Destination } from './model';

interface Props {
  task: string;
  dest: Destination;
  sources: Source[];
  runs: RunRecord[];
  inspect(source: Source): void;
  pick(next: Draft): void;
  close(): void;
}

const group = ({ round }: RunRecord) => (round ? JSON.stringify([round.loop, round.number]) : 'before');

export function SourcePicker({ task, dest, sources, runs, inspect, pick, close }: Props) {
  const t = useT();
  const [round, setRound] = useState('');
  const [node, setNode] = useState('');
  const top = useRef<HTMLHeadingElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const multiple = dest.schema.type === 'array';
  const count = itemsOf(dest.draft, runs).length;
  const results = Map.groupBy(
    sources.filter((s) => accepts(dest, s)),
    (s) => s.record,
  );
  const records = Array.from(results.keys());
  const rounds = new Map(records.map((r) => [group(r), r.round]));
  const nodes = new Map(records.map((r) => [r.node, r.nodeName]));
  const loops = new Set(records.flatMap((r) => (r.round ? [r.round.loop] : [])));
  const filtered = records.filter((r) => (!round || group(r) === round) && (!node || node === r.node));
  const roundName = (r: RunRecord['round']) =>
    r
      ? [
          loops.size > 1 && runs.findLast((record) => record.node === r.loop)?.nodeName,
          t('results.round', { number: r.number }),
        ]
          .filter(Boolean)
          .join(' · ')
      : t('results.earlier');
  useEffect(() => {
    top.current?.focus({ preventScroll: true });
  }, []);
  useEffect(() => {
    if (list.current) list.current.scrollTop = 0;
  }, [round, node]);
  useEffect(() => {
    function escape(e: KeyboardEvent) {
      if (
        e.key !== 'Escape' ||
        e.isComposing ||
        e.keyCode === 229 ||
        e.defaultPrevented ||
        document.querySelector('[aria-modal="true"]')
      )
        return;
      e.preventDefault();
      close();
    }
    document.addEventListener('keydown', escape, true);
    return () => document.removeEventListener('keydown', escape, true);
  }, [close]);

  function option(source: Source, namedGroup = false) {
    const { draft, selected, disabled, bulk } = selection(runs, dest, source);
    const name = nameOf(source);
    const key = source.ref.path;
    const label = t('compose.pickNamed', { name, field: pathName(dest) });
    if (bulk)
      return (
        <Button
          variant="quiet"
          key={key}
          className="cp-bulk"
          aria-label={label}
          aria-pressed={selected}
          disabled={disabled}
          onClick={() => pick(draft)}
        >
          {selected ? <Icons.Check size={14} /> : <Icons.ListPlus size={14} />}
          {namedGroup
            ? t(selected ? 'compose.removeGroup' : 'compose.pickGroup', { name })
            : t(selected ? 'compose.deselectAll' : 'compose.selectAll')}
        </Button>
      );
    return (
      <div className="cp-option" key={key} data-file={!!source.file} data-selected={selected}>
        <button
          className="cp-pick"
          type="button"
          aria-pressed={selected}
          aria-label={label}
          disabled={disabled}
          onClick={() => pick(draft)}
        >
          {source.file ? (
            <span className="cp-thumbnail">
              <Thumbnail source={source} task={task} />
            </span>
          ) : (
            <span className="cp-option-text">{displayValue(source.value) || '""'}</span>
          )}
          <span className="cp-option-name" title={name}>
            {shortNameOf(source)}
          </span>
          <span className="cp-tick" aria-hidden="true">
            {selected && <Icons.Check size={13} />}
          </span>
        </button>
        <IconButton className="cp-expand" label={t('results.inspect', { name })} onClick={() => inspect(source)}>
          <Icons.Maximize2 />
        </IconButton>
      </div>
    );
  }
  return (
    <section className="cp-picker" aria-label={t('results.history')}>
      <header className="cp-picker-head">
        <div className="flex min-w-0 items-center gap-2">
          <h3 ref={top} tabIndex={-1} className="min-w-0 flex-1 truncate font-semibold outline-none">
            {t('compose.pickTitle', { name: dest.label })}
          </h3>
          {nodes.size > 1 && (
            <Select
              label={t('results.nodes')}
              hideLabel
              value={node}
              onChange={(e) => setNode(e.target.value)}
              className="max-w-[40%]"
            >
              <option value="">{t('results.nodes')}</option>
              {Array.from(nodes, ([id, name]) => (
                <option value={id} key={id}>
                  {name}
                </option>
              ))}
            </Select>
          )}
          <IconButton label={t('common.close')} onClick={close}>
            <Icons.X />
          </IconButton>
        </div>
        {rounds.size > 1 && (
          <div role="group" aria-label={t('results.rounds')} className="cp-rounds w-scroll">
            <Button variant="quiet" aria-pressed={!round} onClick={() => setRound('')}>
              {t('results.rounds')}
            </Button>
            {Array.from(rounds, ([key, r]) => (
              <Button variant="quiet" key={key} aria-pressed={round === key} onClick={() => setRound(key)}>
                {roundName(r)}
              </Button>
            ))}
          </div>
        )}
      </header>
      <div ref={list} className="cp-scroll w-scroll">
        {!filtered.length && <p className="w-hint">{t('compose.none')}</p>}
        {filtered.map((record) => {
          const entries = results.get(record)!;
          const groups = entries.filter((source) => Array.isArray(source.value) && selection(runs, dest, source).bulk);
          const files = entries.filter((s) => s.file);
          const values = entries.filter((s) => !s.file && !groups.includes(s));
          return (
            <div key={record.run} className="cp-run">
              <div className="cp-run-head">
                {record.round && <span className="cp-badge">{roundName(record.round)}</span>}
                <h4 className="truncate">{record.nodeName}</h4>
                {groups.map((source) => option(source, groups.length > 1))}
              </div>
              {!!files.length && <div className="cp-grid">{files.map((source) => option(source))}</div>}
              {values.map((source) => option(source))}
            </div>
          );
        })}
      </div>
      {multiple && (
        <div className="cp-picker-bar">
          <span aria-live="polite">
            {t('compose.picked', { count })}
            {typeof dest.schema.maxItems === 'number' && (
              <span className="text-w-fg-3"> · {t('compose.limit', { count: dest.schema.maxItems })}</span>
            )}
          </span>
          <Button onClick={close} variant="primary">
            <Icons.Check size={15} />
            {t('compose.pickedDone')}
          </Button>
        </div>
      )}
    </section>
  );
}
