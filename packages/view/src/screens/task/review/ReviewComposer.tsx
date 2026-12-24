import { useLayoutEffect, useRef, type ReactNode } from 'react';
import { ComposerBox, isSendKey } from '../../../conversation';
import { useT } from '../../../i18n';
import { IconButton, Icons } from '../../../ui';
import { renderMarkdownPreview } from '../../../ui/MarkdownText';
import { matches, shortNameOf, type Source } from '../results/source';
import { discard, type FeedbackDraft } from './model';

interface Props {
  draft: FeedbackDraft;
  items: Source[];
  change(next: FeedbackDraft): void;
  select(index: number): void;
  send?(): void;
  children?: ReactNode;
}

export function ReviewComposer({ draft, items, change, select, send, children }: Props) {
  const t = useT();
  const strip = useRef<HTMLDivElement>(null);
  const { targets, active, instruction, source: current } = draft;
  const previousSize = useRef(targets.length);
  useLayoutEffect(() => {
    const added = targets.length > previousSize.current;
    previousSize.current = targets.length;
    const index = active ?? (added ? targets.length - 1 : targets.findIndex((target) => matches(target.ref, current)));
    strip.current?.children[index]?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
  }, [active, current, targets]);
  if (!send && !targets.length && !instruction) return null;

  return (
    <div className="rv-dock td-step-dock td-input-dock w-scroll" data-readonly={!send}>
      <ComposerBox
        compact
        editor={
          send
            ? {
                rows: 1,
                'aria-label': t('review.message'),
                placeholder: t('review.messageHint'),
                value: instruction,
                renderPreview: renderMarkdownPreview,
                onChange: (instruction) => change({ ...draft, instruction }),
                onKeyDown: (event) => {
                  if (instruction.trim() && isSendKey(event.nativeEvent)) {
                    event.preventDefault();
                    send();
                  }
                },
                toolbarEnd: children,
              }
            : undefined
        }
      >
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
                      <Icons.X size={12} />
                    </IconButton>
                  )}
                </span>
              );
            })}
          </div>
        )}
        {!send && instruction && <p className="w-scroll">{instruction}</p>}
      </ComposerBox>
    </div>
  );
}
