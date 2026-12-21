import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { isSendKey } from '../../../conversation';
import { useT } from '../../../i18n';
import { IconButton, Icons, Textarea } from '../../../ui';
import { matches, shortNameOf, type Source } from '../results/source';
import { discard, type FeedbackDraft } from './model';

interface Props {
  draft: FeedbackDraft;
  items: Source[];
  invalid: boolean;
  change(next: FeedbackDraft): void;
  select(index: number): void;
  send?(): void;
  children?: ReactNode;
}

export function ReviewComposer({ draft, items, invalid, change, select, send, children }: Props) {
  const t = useT();
  const [extra, showExtra] = useState(false);
  const strip = useRef<HTMLDivElement>(null);
  const { targets, active, instruction, data, source: current } = draft;
  const previousSize = useRef(targets.length);
  const expanded = invalid || extra;
  useLayoutEffect(() => {
    const added = targets.length > previousSize.current;
    previousSize.current = targets.length;
    const index = active ?? (added ? targets.length - 1 : targets.findIndex((target) => matches(target.ref, current)));
    strip.current?.children[index]?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
  }, [active, current, targets]);
  if (!send && !targets.length && !instruction && !data) return null;

  return (
    <div className="rv-dock w-scroll" data-readonly={!send}>
      <div className="w-composer-box">
        {targets.length > 0 && (
          <div
            ref={strip}
            className="rv-chips w-scroll"
            role="group"
            aria-label={t('review.total', { count: targets.length })}
            onWheel={(event) => {
              const row = event.currentTarget;
              if (row.scrollWidth > row.clientWidth && !event.deltaX && !event.shiftKey && !event.ctrlKey)
                row.scrollLeft += event.deltaY;
            }}
          >
            {targets.map((target, index) => {
              const source = items.find((s) => matches(target.ref, s.ref));
              if (!source) return null;
              const name = shortNameOf(source);
              const label = name + ' · ' + target.message;
              return (
                <span key={index} className="rv-chip" data-active={active === index}>
                  <button
                    type="button"
                    aria-label={label}
                    title={label}
                    aria-pressed={active === index}
                    onClick={() => select(index)}
                  >
                    <strong>{name}</strong>
                    <i aria-hidden="true">·</i>
                    <span>{target.message}</span>
                  </button>
                  {send && (
                    <IconButton
                      label={t('review.removeChip', { name: label })}
                      onClick={() => change(discard(draft, index))}
                    >
                      <Icons.X />
                    </IconButton>
                  )}
                </span>
              );
            })}
          </div>
        )}
        {send ? (
          <>
            <textarea
              className="w-composer-input w-scroll"
              rows={1}
              aria-label={t('review.message')}
              placeholder={t('review.messageHint')}
              value={instruction}
              onChange={(e) => change({ ...draft, instruction: e.target.value })}
              onKeyDown={(e) => {
                if (instruction.trim() && isSendKey(e.nativeEvent)) {
                  e.preventDefault();
                  send();
                }
              }}
            />
            {expanded && (
              <Textarea
                label={t('review.requestData')}
                className="rv-data font-mono"
                rows={3}
                value={data}
                error={invalid ? t('results.invalid') : undefined}
                onChange={(e) => change({ ...draft, data: e.target.value })}
              />
            )}
            <div className="rv-bar">
              <IconButton
                label={t('review.requestData')}
                aria-expanded={expanded}
                className="rv-extra"
                data-filled={!!data.trim()}
                onClick={() => showExtra(!extra)}
              >
                <Icons.Braces />
              </IconButton>
              {children}
            </div>
          </>
        ) : (
          <>
            {instruction && <p className="w-scroll">{instruction}</p>}
            {data && <pre className="cp-raw w-scroll">{data}</pre>}
          </>
        )}
      </div>
    </div>
  );
}
