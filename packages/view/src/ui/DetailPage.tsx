import { Children, useEffect, useRef, useState, type ReactNode } from 'react';
import { ChevronRight, PanelLeft } from 'lucide-react';
import { IconButton } from './Button';

interface Props {
  title: string;
  parents: ReactNode;
  sidebarLabel?: string;
  collapsedActions?: ReactNode;
  onBack(): void;
  children(closeNarrowSidebar: () => void): ReactNode;
}

/** Workflow lists and task details share the same breadcrumb and collapsible information column. */
export function DetailPage({ title, parents, sidebarLabel, collapsedActions, onBack, children }: Props) {
  const container = useRef<HTMLElement>(null);
  const [{ narrow, sidebar }, setLayout] = useState({ narrow: false, sidebar: true });
  useEffect(() => {
    if (!container.current || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => {
      const width = container.current?.clientWidth;
      if (!width) return;
      const slim = width <= 720;
      setLayout((previous) => (previous.narrow === slim ? previous : { narrow: slim, sidebar: !slim }));
    });
    observer.observe(container.current);
    return () => observer.disconnect();
  }, []);
  useEffect(() => {
    function back(event: KeyboardEvent) {
      if (event.key !== 'Escape' || event.defaultPrevented || event.isComposing) return;
      if (document.querySelector('[aria-modal="true"]')) return;
      if (
        event.target instanceof Element &&
        (event.target.closest('[role="menu"]') ||
          (!container.current?.contains(event.target) && event.target.closest('nav')))
      )
        return;
      if (narrow && sidebar && sidebarLabel) setLayout({ narrow, sidebar: false });
      else onBack();
    }
    document.addEventListener('keydown', back);
    return () => document.removeEventListener('keydown', back);
  }, [onBack, narrow, sidebar, sidebarLabel]);
  const content = children(() => {
    if (narrow) setLayout({ narrow, sidebar: false });
  });
  return (
    <section className="w-detail" ref={container} data-sidebar={sidebar} data-narrow={narrow || undefined}>
      <header className="w-detail-path">
        {sidebarLabel && (
          <IconButton
            label={sidebarLabel}
            aria-expanded={sidebar}
            onClick={() => setLayout({ narrow, sidebar: !sidebar })}
          >
            <PanelLeft />
          </IconButton>
        )}
        {Children.map(
          parents,
          (link) =>
            link && (
              <>
                {link}
                <ChevronRight size={13} className="shrink-0 text-w-fg-3" />
              </>
            ),
        )}
        <h1 className="min-w-0 flex-1 truncate font-medium" title={title}>
          {title}
        </h1>
        {!sidebar && collapsedActions}
      </header>
      {sidebarLabel ? <div className="w-detail-body">{content}</div> : content}
    </section>
  );
}
