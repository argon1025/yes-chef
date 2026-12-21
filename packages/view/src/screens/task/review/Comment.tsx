import { useEffect, useEffectEvent, useLayoutEffect, useRef } from 'react';
import { isSendKey } from '../../../conversation';
import { useT } from '../../../i18n';
import { Button, IconButton, Icons } from '../../../ui';
import { locationText, type Annotation } from '../results/locations';
import { nameOf, type Source } from '../results/source';
import { discard, stage, type FeedbackDraft } from './model';
import { followAnchor } from './position';

interface Props {
  draft: FeedbackDraft;
  comments: Annotation[];
  source: Source;
  readOnly: boolean;
  change(draft: FeedbackDraft): void;
  select(index: number, edit?: boolean): void;
}

export function Comment({ comments, source, draft, change, select, readOnly }: Props) {
  const t = useT();
  const { note, active } = draft;
  const item = comments.find((c) => c.index === active);
  const location = note ? note.location : item?.target.location;
  const popover = useRef<HTMLDivElement>(null);
  const field = useRef<HTMLTextAreaElement>(null);
  const ready = !!note?.message.trim();
  const editing = note?.edit !== undefined;

  useLayoutEffect(() => {
    const panel = popover.current;
    if (!panel) return;
    if (field.current && location?.kind !== 'page' && location?.kind !== 'time')
      field.current.focus({ preventScroll: true });
    return followAnchor(panel, location?.kind);
  }, [active, location, editing]);

  function close(keep: boolean) {
    change({ ...(keep ? stage(draft) : draft), note: undefined, active: undefined });
  }

  const dismiss = useEffectEvent(close);
  useEffect(() => {
    function escape(event: KeyboardEvent) {
      if (
        event.key !== 'Escape' ||
        event.defaultPrevented ||
        event.isComposing ||
        event.keyCode === 229 ||
        document.querySelector('[aria-modal="true"]')
      )
        return;
      event.preventDefault();
      dismiss(false);
    }
    function outside(event: PointerEvent) {
      const target = event.target;
      if (!(target instanceof Element) || !target.closest('.cp-preview')) return;
      if (target.closest('button, input, video, audio, mark, iframe')) return;
      dismiss(true);
    }
    document.addEventListener('keydown', escape, true);
    document.addEventListener('pointerdown', outside);
    return () => {
      document.removeEventListener('keydown', escape, true);
      document.removeEventListener('pointerdown', outside);
    };
  }, []);

  const label = !location
    ? (source.file?.filename ?? nameOf(source))
    : location.kind === 'point'
      ? t('review.pin')
      : location.kind === 'area'
        ? t('review.region')
        : locationText(t, location);

  return (
    <div ref={popover} className="rv-comment w-scroll" role="group" aria-label={t('review.comments')}>
      <div className="rv-comment-head">
        {item && <span className="rv-number">{item.number}</span>}
        <span className="rv-where" title={location ? locationText(t, location) : label}>
          {label}
        </span>
        {item && !note && (
          <>
            {comments.length > 1 && (
              <>
                <IconButton label={t('review.prevComment')} onClick={() => select(comments.at(item.number - 2)!.index)}>
                  <Icons.ChevronLeft />
                </IconButton>
                <IconButton
                  label={t('review.nextComment')}
                  onClick={() => select(comments[item.number % comments.length]!.index)}
                >
                  <Icons.ChevronRight />
                </IconButton>
              </>
            )}
            {!readOnly && (
              <>
                <IconButton label={t('review.edit', { number: item.number })} onClick={() => select(item.index, true)}>
                  <Icons.Pencil />
                </IconButton>
                <IconButton
                  className="rv-delete"
                  label={t('review.removeTarget', { number: item.number })}
                  onClick={() => change(discard(draft, item.index))}
                >
                  <Icons.Trash2 />
                </IconButton>
              </>
            )}
          </>
        )}
        <IconButton label={t('common.close')} onClick={() => close(false)}>
          <Icons.X />
        </IconButton>
      </div>
      {note && !readOnly ? (
        <>
          <textarea
            ref={field}
            className="w-scroll"
            rows={2}
            aria-label={t('review.comment')}
            placeholder={
              location
                ? t('review.commentHint')
                : t('review.wholeHint', { name: source.file?.filename ?? nameOf(source) })
            }
            value={note.message}
            onChange={(e) => change({ ...draft, note: { ...note, message: e.target.value } })}
            onKeyDown={(e) => {
              if (isSendKey(e.nativeEvent)) {
                e.preventDefault();
                if (ready) close(true);
              }
            }}
          />
          <div className="rv-editor-actions">
            <span className="w-hint">{t('review.newline')}</span>
            <Button className="rv-add" variant="primary" disabled={!ready} onClick={() => close(true)}>
              <Icons.Check size={14} />
              {t(editing ? 'results.save' : 'review.addTarget')}
            </Button>
          </div>
        </>
      ) : (
        <p className="rv-message">{item?.target.message}</p>
      )}
    </div>
  );
}
