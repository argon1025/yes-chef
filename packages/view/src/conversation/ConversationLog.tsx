import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { useT } from '../i18n';
import { cx, reducedMotion, Icons } from '../ui';
import './conversation.css';

const NEAR_BOTTOM = 48;

function useStick(count: number, follow = true) {
  const viewport = useRef<HTMLDivElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const stuck = useRef(follow);
  const seen = useRef(count);
  const [fresh, setFresh] = useState(false);

  useEffect(() => {
    if (!follow) return;
    const view = viewport.current;
    const inner = content.current;
    if (!view || !inner) return;
    let lastTop = view.scrollTop;
    let lastHeight = view.clientHeight;
    // Does not pull the content to the bottom while reading expanded inputs or execution records.
    const onClick = (event: MouseEvent) => {
      if (event.target instanceof Element && event.target.closest('details:not([open]) > summary'))
        stuck.current = false;
    };
    const onScroll = () => {
      const fromBottom = view.scrollHeight - view.scrollTop - view.clientHeight;
      // Only detaches when the user scrolls up, not because content was added or the message box shrank after sending.
      if (fromBottom < NEAR_BOTTOM) {
        stuck.current = true;
        setFresh(false);
      } else if (view.scrollTop < lastTop && view.clientHeight === lastHeight) {
        stuck.current = false;
      }
      lastTop = view.scrollTop;
      lastHeight = view.clientHeight;
    };
    view.addEventListener('scroll', onScroll, { passive: true });
    view.addEventListener('click', onClick);
    const onResize = () => {
      if (stuck.current) view.scrollTop = view.scrollHeight;
      // After the loading indicator disappears, it records the browser's adjusted position after the scroll event,
      // but before the scroll event fires.
      onScroll();
    };
    onResize();
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(onResize);
    observer?.observe(inner);
    observer?.observe(view);
    return () => {
      view.removeEventListener('scroll', onScroll);
      view.removeEventListener('click', onClick);
      observer?.disconnect();
    };
  }, [follow]);

  useEffect(() => {
    if (follow && count > seen.current && !stuck.current) setFresh(true);
    seen.current = count;
  }, [count, follow]);

  const toBottom = useCallback(() => {
    const view = viewport.current;
    if (!view) return;
    stuck.current = true;
    setFresh(false);
    if (typeof view.scrollTo === 'function') {
      view.scrollTo({ top: view.scrollHeight, behavior: reducedMotion() ? 'auto' : 'smooth' });
    } else {
      view.scrollTop = view.scrollHeight;
    }
  }, []);

  return { viewport, content, fresh: follow && fresh, toBottom };
}

interface LogProps {
  label: string;
  count: number;
  follow?: boolean;
  className?: string;
  contentClassName: string;
  children: ReactNode;
}
export function ConversationLog({ label, count, follow = true, className, contentClassName, children }: LogProps) {
  const t = useT();
  const { viewport, content, fresh, toBottom } = useStick(count, follow);
  return (
    <div className={cx('relative flex min-h-0 flex-1 flex-col', className)}>
      <div ref={viewport} className="td-scroll w-scroll" role="log" aria-label={label} tabIndex={0}>
        <div ref={content} className={contentClassName}>
          {children}
        </div>
      </div>
      {fresh && (
        <button type="button" className="td-fresh" onClick={toBottom}>
          <Icons.ChevronDown size={13} />
          {t('task.newEvents')}
        </button>
      )}
    </div>
  );
}
