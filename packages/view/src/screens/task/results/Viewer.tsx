import { useEffect, useRef, type ReactNode } from 'react';
import type { FeedbackTarget, ValueRef } from '@yes-chef/core/api';
import { useT } from '../../../i18n';
import { displayValue } from '../../../json';
import { Icons, IconButton, isTyping } from '../../../ui';
import { Download, Preview, Thumbnail } from './Preview';
import type { Marks } from './locations';
import { fileDetail, nameOf, matches, type Source } from './source';
import './viewer.css';

interface Props extends Marks {
  task: string;
  items: Source[];
  source: Source;
  targets?: FeedbackTarget[];
  tools?: ReactNode;
  children?: ReactNode;
  navigate(ref: ValueRef): void;
}

export function Viewer({ task, items, source, targets = [], tools, children, navigate, ...marks }: Props) {
  const t = useT();
  const selected = useRef<HTMLButtonElement>(null);
  const index = items.indexOf(source);
  const grouped = items[0]?.record !== items.at(-1)?.record;
  const title = (grouped ? source.record.nodeName + ' · ' : '') + nameOf(source);
  useEffect(() => {
    selected.current?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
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
          navigate(next.ref);
          if (rail) requestAnimationFrame(() => selected.current?.focus({ preventScroll: true }));
        }
      }}
    >
      {items.length > 1 && (
        <div className="rv-rail">
          <IconButton label={t('review.prev')} disabled={!index} onClick={() => navigate(items[index - 1]!.ref)}>
            <Icons.ChevronLeft />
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
            {items.map((item) => {
              const current = source === item;
              const name = nameOf(item);
              const count = targets.filter((target) => matches(target.ref, item.ref)).length;
              const file = item.file;
              const detail = file ? fileDetail(item) : displayValue(item.value);
              return (
                <button
                  key={JSON.stringify(item.ref)}
                  type="button"
                  className="rv-tile"
                  aria-current={current}
                  aria-label={t('results.inspect', { name })}
                  aria-description={count ? t('review.commentCount', { count }) : undefined}
                  title={item.record.nodeName + ' · ' + name}
                  ref={current ? selected : null}
                  onClick={() => {
                    if (!current) navigate(item.ref);
                  }}
                >
                  <span className="rv-thumbnail">
                    {file ? <Thumbnail task={task} source={item} /> : <Icons.Type size={19} />}
                  </span>
                  <span className="rv-label">
                    <strong>{file?.name || name}</strong>
                    {(grouped || detail) && <span>{grouped ? item.record.nodeName : detail}</span>}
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
            onClick={() => navigate(items[index + 1]!.ref)}
          >
            <Icons.ChevronRight />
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
            <Download source={source} task={task} />
          </div>
        </div>
        <Preview task={task} source={source} {...marks} />
        {children}
      </div>
    </section>
  );
}
