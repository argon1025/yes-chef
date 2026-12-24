import { useEffect, useRef, type ReactNode } from 'react';
import type { FeedbackTarget, StoredFile } from '@yes-chef/core/api';
import { useT } from '../../../i18n';
import { displayValue } from '../../../json';
import { Icons, IconButton, isTyping } from '../../../ui';
import { FileDownload } from '../../../files';
import { Preview, Thumbnail } from './Preview';
import type { Marks } from './locations';
import { fileDetail, nameOf, matches, refKey, type Source } from './source';
import './viewer.css';

// Only move the thumbnail strip. The review instructions may extend past the fold.
const revealTile = { block: 'nearest', inline: 'nearest', container: 'nearest' } as const;

export type ViewerItem = Source | StoredFile;

interface Props<T extends ViewerItem> extends Marks {
  task: string;
  items: readonly T[];
  focusRail?: boolean;
  source: T;
  targets?: FeedbackTarget[];
  tools?: ReactNode;
  children?: ReactNode;
  navigate(item: T): void;
}

// Sent files have no run or output reference. Keep navigation in the caller's original list.
export function Viewer<T extends ViewerItem>({
  task,
  items,
  focusRail,
  source,
  targets = [],
  tools,
  children,
  navigate,
  ...marks
}: Props<T>) {
  const t = useT();
  const selected = useRef<HTMLButtonElement>(null);
  const index = items.indexOf(source);
  const record = 'ref' in source ? source.record : undefined;
  const grouped = record && items.some((item) => 'ref' in item && item.record !== record);
  const multipleRounds =
    grouped && items.some((item) => 'ref' in item && item.record.round?.number !== record.round?.number);
  const entries = items.map((item: ViewerItem) => {
    if (!('ref' in item)) return { key: item.path, name: item.filename, title: item.filename, file: item };
    const { round, nodeName } = item.record;
    const from = multipleRounds && round ? t('results.round', { number: round.number }) + ' · ' + nodeName : nodeName;
    const name = nameOf(item);
    return {
      key: refKey(item.ref),
      name,
      title: from + ' · ' + name,
      label: item.file?.name || name,
      detail: grouped ? from : item.file ? fileDetail(item) : displayValue(item.value),
      file: item.file,
      count: targets.filter((target) => matches(target.ref, item.ref)).length,
    };
  });
  const entry = entries[index]!;
  const title = grouped ? entry.title : entry.name;
  useEffect(() => {
    if (focusRail) selected.current?.focus({ preventScroll: true });
  }, [focusRail]);
  useEffect(() => {
    selected.current?.scrollIntoView?.(revealTile);
  }, [index]);

  return (
    <section
      className="rv-viewer"
      aria-label={t('results.preview')}
      onKeyDown={(e) => {
        if (
          isTyping(e.target) ||
          e.target instanceof HTMLMediaElement ||
          e.defaultPrevented ||
          e.shiftKey ||
          e.metaKey ||
          e.ctrlKey ||
          e.altKey
        )
          return;
        const rail = e.target instanceof HTMLElement && e.target.closest('.rv-tile');
        const step =
          e.key === 'ArrowLeft' || (rail && e.key === 'ArrowUp')
            ? -1
            : e.key === 'ArrowRight' || (rail && e.key === 'ArrowDown')
              ? 1
              : 0;
        const next = items[index + step];
        if (step && next) {
          e.preventDefault();
          navigate(next);
          if (rail) requestAnimationFrame(() => selected.current?.focus({ preventScroll: true }));
        }
      }}
    >
      {items.length > 1 && (
        <div className="rv-rail">
          <IconButton label={t('review.prev')} disabled={!index} onClick={() => navigate(items[index - 1]!)}>
            <Icons.ChevronLeft size={16} />
          </IconButton>
          <nav
            className="rv-list w-scroll"
            aria-label={t('review.items', { count: items.length })}
            onWheel={(e) => {
              const list = e.currentTarget;
              if (list.scrollWidth > list.clientWidth && !e.deltaX && !e.shiftKey && !e.ctrlKey)
                list.scrollLeft += e.deltaY;
            }}
          >
            {entries.map((item, i) => {
              const current = index === i;
              const { name, count = 0, file, detail } = item;
              return (
                <button
                  key={item.key}
                  type="button"
                  className="rv-tile"
                  aria-current={current}
                  aria-label={t('results.inspect', { name })}
                  aria-description={count ? t('review.commentCount', { count }) : undefined}
                  title={item.title}
                  ref={current ? selected : null}
                  onClick={() => {
                    if (!current) navigate(items[i]!);
                  }}
                >
                  <span className="rv-thumbnail">
                    {file ? <Thumbnail task={task} file={file} /> : <Icons.Type size={19} />}
                  </span>
                  <span className="rv-label">
                    <strong>{item.label ?? name}</strong>
                    {detail && <span>{detail}</span>}
                  </span>
                  {count > 0 && (
                    <span className="rv-count" aria-label={t('review.commentCount', { count })}>
                      {count}
                    </span>
                  )}
                </button>
              );
            })}
          </nav>
          <IconButton
            label={t('review.next')}
            disabled={index === items.length - 1}
            onClick={() => navigate(items[index + 1]!)}
          >
            <Icons.ChevronRight size={16} />
          </IconButton>
        </div>
      )}
      <div className="rv-stage">
        <div className="rv-toolbar">
          <h3 className="min-w-0 truncate" title={title}>
            {title}
          </h3>
          {items.length > 1 && (
            <span className="rv-index" aria-live="polite">
              {index + 1} / {items.length}
            </span>
          )}
          <div className="rv-actions">
            {tools}
            {entry.file && <FileDownload owner="tasks" id={task} file={entry.file} />}
          </div>
        </div>
        <Preview
          key={entry.key}
          task={task}
          name={entry.name}
          file={entry.file}
          value={'ref' in source ? source.value : undefined}
          {...marks}
        />
        {children}
      </div>
    </section>
  );
}
