import type { Draft, RunRecord } from '@yes-chef/core/api';
import { isFileSchema } from '@yes-chef/workflow';
import { useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useT } from '../../../i18n';
import { displayValue } from '../../../json';
import { Button, FilterSelect, IconButton, Icons } from '../../../ui';
import { ResultPage } from '../results/Inspect';
import { FileCaption } from '../results/FileTile';
import { Thumbnail } from '../results/Preview';
import { Viewer } from '../results/Viewer';
import { matches, nameOf, shortNameOf, sourceItems, type Source } from '../results/source';
import { accepts, itemSchema, itemsOf, selectionOptions, type Destination } from './model';

interface Props {
  task: string;
  dest: Destination;
  sources: Source[];
  runs: RunRecord[];
  apply(next: Draft): void;
  close(): void;
}

const group = ({ round }: RunRecord) => (round ? JSON.stringify([round.loop, round.number]) : 'before');

function summary(source: Source) {
  const leaves = sourceItems(source);
  const files = leaves.filter((s) => s.file);
  const text = leaves
    .filter((s) => !s.file)
    .map((s) => displayValue(s.value) || '""')
    .join(' · ');
  return { files, text };
}

// Keep the draft local until the user accepts the selection. Filtering never changes membership or order.
export function SourcePicker({ task, dest, sources, runs, apply, close }: Props) {
  const t = useT();
  const [draft, stage] = useState(dest.draft);
  const [round, setRound] = useState('');
  const [node, setNode] = useState('');
  const [filtersOpen, setFiltersOpen] = useState(false);
  const filterId = useId();
  const filterButton = useRef<HTMLButtonElement>(null);
  const [preview, setPreview] = useState<Source>();
  const trigger = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const multiple = dest.schema.type === 'array';
  const items = multiple ? itemsOf(draft, runs) : [];
  const candidates = useMemo(() => sources.filter((s) => accepts(dest, s)), [sources, dest]);
  const records = Array.from(new Set(candidates.map((s) => s.record)));
  const rounds = new Map(records.map((r) => [group(r), r.round]));
  const nodes = new Map(records.map((r) => [r.node, r.nodeName]));
  const loops = new Set(records.flatMap((r) => (r.round ? [r.round.loop] : [])));
  const roundName = (r: RunRecord['round']) =>
    r
      ? [
          loops.size > 1 && runs.findLast((record) => record.node === r.loop)?.nodeName,
          t('results.round', { number: r.number }),
        ]
          .filter(Boolean)
          .join(' · ')
      : t('results.earlier');
  const canFilter = rounds.size > 1 || nodes.size > 1;
  const filters = [round && roundName(rounds.get(round)), nodes.get(node)].filter(Boolean);
  const filteredBy = filters.join(' · ');
  const options = selectionOptions(
    dest,
    items,
    candidates.filter(({ record }) => (!round || group(record) === round) && (!node || node === record.node)),
  );
  const results = Map.groupBy(options, (entry) => entry.source.record);
  const visible = options.filter((entry) => !entry.bulk).map((entry) => entry.source);
  const current = preview && options.find((entry) => matches(entry.source.ref, preview.ref));
  const min = dest.schema.minItems;
  const max = dest.schema.maxItems;
  const tooFew = typeof min === 'number' && items.length < min;
  const limit = tooFew
    ? t('compose.min', { count: min })
    : typeof max === 'number'
      ? t('compose.limit', { count: max })
      : null;
  const showingPreview = !!current;

  useLayoutEffect(() => {
    if (list.current) list.current.scrollTop = 0;
  }, [round, node]);
  useLayoutEffect(() => {
    if (!showingPreview && trigger.current) {
      if (trigger.current.isConnected) trigger.current.focus({ preventScroll: true });
      else list.current?.focus({ preventScroll: true });
      trigger.current = null;
    }
  }, [showingPreview]);

  function pick(next: Draft) {
    if (!multiple) return apply(next);
    stage(next);
    setPreview(undefined);
  }
  function closeFilters() {
    setFiltersOpen(false);
    filterButton.current?.focus({ preventScroll: true });
  }
  function option({ source, next, selected, disabled, bulk, order }: (typeof options)[number], namedGroup = false) {
    const name = nameOf(source);
    const key = source.ref.path;
    const label = t('compose.pickNamed', { name, field: dest.label });
    if (bulk)
      return (
        <Button
          variant="quiet"
          key={key}
          className="cp-bulk"
          aria-label={label}
          aria-pressed={selected}
          disabled={disabled}
          onClick={() => pick(next())}
        >
          {namedGroup
            ? t(selected ? 'compose.removeGroup' : 'compose.pickGroup', { name })
            : t(selected ? 'compose.deselectAll' : 'compose.selectAll')}
        </Button>
      );
    const { files, text } = summary(source);
    return (
      <div className="cp-option" key={key} data-file={!!source.file} data-selected={selected}>
        <button
          className="cp-pick"
          type="button"
          aria-pressed={selected}
          aria-label={label}
          aria-description={order ? t('compose.order', { count: order }) : undefined}
          disabled={disabled}
          onClick={() => pick(next())}
        >
          {source.file ? (
            <FileCaption task={task} file={source.file} name={shortNameOf(source)} />
          ) : (
            <>
              {!!files.length && (
                <span className="cp-set">
                  {files.slice(0, 4).map((s) => (
                    <span className="cp-thumbnail" key={s.ref.path}>
                      <Thumbnail task={task} file={s.file} />
                    </span>
                  ))}
                  {files.length > 4 && <span>+{files.length - 4}</span>}
                </span>
              )}
              {text && <span className="cp-option-text">{text}</span>}
            </>
          )}
          {!source.file && source.ref.path && (
            <span className="cp-option-name" title={name}>
              {shortNameOf(source)}
            </span>
          )}
          {!!order && (
            <span className="cp-index" aria-hidden="true">
              {order}
            </span>
          )}
        </button>
        <IconButton
          className="cp-expand"
          label={t('results.inspect', { name })}
          onClick={(e) => {
            trigger.current = e.currentTarget;
            setPreview(source);
          }}
        >
          <Icons.Maximize2 size={14} />
        </IconButton>
      </div>
    );
  }

  const title = dest.trail.length ? t('compose.pickTitle', { name: dest.label }) : t('compose.fromRuns');
  return (
    <ResultPage
      title={current?.source.record.nodeName ?? title}
      round={current?.source.record.round?.number}
      back={current ? () => setPreview(undefined) : close}
      backLabel={current ? t('compose.back') : undefined}
      onEscape={!current && filtersOpen ? closeFilters : undefined}
      tools={
        !current &&
        canFilter && (
          <Button
            ref={filterButton}
            variant="quiet"
            className="cp-filter"
            aria-label={t('compose.filter')}
            aria-description={filteredBy || undefined}
            aria-expanded={filtersOpen}
            aria-controls={filtersOpen ? filterId : undefined}
            title={filteredBy || t('compose.filter')}
            data-filtered={filters.length || undefined}
            onClick={() => setFiltersOpen(!filtersOpen)}
          >
            <Icons.ListFilter size={16} />
            {filteredBy && !filtersOpen && <span>{filteredBy}</span>}
          </Button>
        )
      }
      actions={
        current ? (
          <Button variant="primary" disabled={current.disabled} onClick={() => pick(current.next())}>
            {t(multiple && current.selected ? 'compose.unpick' : 'compose.applyItem')}
          </Button>
        ) : (
          multiple && (
            <>
              <span className="cp-count" aria-live="polite">
                <span>{t('compose.picked', { count: items.length })}</span>
                {limit && <span className="text-w-fg-3">{limit}</span>}
              </span>
              <Button
                variant="primary"
                disabled={tooFew && isFileSchema(itemSchema(dest.schema))}
                onClick={() => apply(draft ?? { items: [] })}
              >
                {t('compose.pickedDone')}
              </Button>
            </>
          )
        )
      }
    >
      <section className="cp-picker" aria-label={t('results.history')}>
        <div className="cp-browser" hidden={!!current}>
          {canFilter && filtersOpen && (
            <div id={filterId} role="group" aria-label={t('compose.filter')} className="cp-filters">
              {rounds.size > 1 && (
                <FilterSelect
                  label={t('results.rounds')}
                  value={round}
                  onChange={setRound}
                  options={[
                    { value: '', label: t('results.rounds') },
                    ...Array.from(rounds, ([value, r]) => ({ value, label: roundName(r) })),
                  ]}
                />
              )}
              {nodes.size > 1 && (
                <FilterSelect
                  label={t('results.nodes')}
                  value={node}
                  onChange={setNode}
                  options={[
                    { value: '', label: t('results.nodes') },
                    ...Array.from(nodes, ([value, label]) => ({ value, label })),
                  ]}
                />
              )}
              {filteredBy && (
                <Button
                  variant="quiet"
                  onClick={() => {
                    setRound('');
                    setNode('');
                    closeFilters();
                  }}
                >
                  {t('compose.clearFilters')}
                </Button>
              )}
            </div>
          )}
          <div ref={list} className="cp-scroll w-scroll" tabIndex={-1}>
            {!results.size && <p className="w-hint py-8 text-center">{t('compose.noMatches')}</p>}
            {Array.from(results, ([record, entries]) => {
              const groups = entries.filter(
                ({ bulk, source }) =>
                  bulk && !(typeof max === 'number' && Array.isArray(source.value) && source.value.length > max),
              );
              const files = entries.filter((entry) => entry.source.file);
              const values = entries.filter((entry) => !entry.source.file && !entry.bulk);
              return (
                <div key={record.run} className="cp-run">
                  <div className="cp-run-head">
                    {record.round && <span className="cp-badge">{roundName(record.round)}</span>}
                    <h4 className="truncate" title={record.nodeName}>
                      {record.nodeName}
                    </h4>
                    {groups.map((entry) => option(entry, groups.length > 1))}
                  </div>
                  {!!files.length && (
                    <div className="cp-grid" data-count={files.length}>
                      {files.map((entry) => option(entry))}
                    </div>
                  )}
                  {values.map((entry) => option(entry))}
                </div>
              );
            })}
          </div>
        </div>
        {current && (
          <Viewer task={task} items={visible} focusRail source={current.source} navigate={(item) => setPreview(item)} />
        )}
      </section>
    </ResultPage>
  );
}
