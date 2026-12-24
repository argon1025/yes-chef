import { Activity, createContext, useContext, useRef, useState, type ReactNode } from 'react';
import { matches, resultItems, type Source } from './source';
import { SentAttachments } from './FileTile';
import { ConversationLayout } from '../../../conversation';
import { StepRequest } from '../StepRequest';
import { useT } from '../../../i18n';
import { IconButton, Icons, useEscape } from '../../../ui';
import { Viewer, type ViewerItem } from './Viewer';

interface InspectionState {
  source: ViewerItem;
  items: readonly ViewerItem[];
}

const Inspection = createContext<((source: Source, selection?: Source[]) => void) | null>(null);

export function useInspect() {
  const inspect = useContext(Inspection);
  if (!inspect) throw new Error('A result preview needs a task workspace.');
  return inspect;
}

// Keep the composition form, filters and scroll positions mounted while previewing one result in the same task.
export function ResultPreviews({ task, children }: { task: string; children: ReactNode }) {
  const t = useT();
  const [opened, show] = useState<InspectionState>();
  const trigger = useRef<HTMLElement | null>(null);
  const record = opened && 'ref' in opened.source ? opened.source.record : undefined;
  function open(next: InspectionState) {
    trigger.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    show(next);
  }
  function inspect(source: Source, selection?: Source[]) {
    // A final selection can span several runs. Keep its order and exclude unrelated candidates.
    const items = selection ?? resultItems([source.record]);
    const initial = items.find((item) => matches(item.ref, source.ref));
    open(initial ? { source: initial, items } : { source, items: [source] });
  }
  function close() {
    show(undefined);
    requestAnimationFrame(() => trigger.current?.focus({ preventScroll: true }));
  }
  return (
    <>
      <Activity mode={opened ? 'hidden' : 'visible'}>
        <ConversationLayout
          value={{
            panel: StepRequest,
            compactChoices: true,
            renderFiles: (files) => (
              <SentAttachments task={task} files={files} inspect={(source) => open({ items: files, source })} />
            ),
          }}
        >
          <Inspection value={inspect}>{children}</Inspection>
        </ConversationLayout>
      </Activity>
      {opened && (
        <ResultPage title={record?.nodeName ?? t('attachment.list')} round={record?.round?.number} back={close}>
          <Viewer task={task} {...opened} navigate={(source) => show({ ...opened, source })} />
        </ResultPage>
      )}
    </>
  );
}

interface PageProps {
  title: string;
  round?: number;
  back(): void;
  backLabel?: string;
  onEscape?(): void;
  tools?: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
}

// Browsing previous results and inspecting a single file share the same place in the task.
export function ResultPage({ title, round, back, backLabel, onEscape, tools, actions, children }: PageProps) {
  const t = useT();
  const page = useRef<HTMLDivElement>(null);
  useEscape(
    ({ target }) => {
      const panel = target instanceof Element && target.closest('.td-panel');
      if (page.current?.closest('[inert]') || (panel && !panel.contains(page.current))) return false;
      (onEscape ?? back)();
    },
    { capture: true },
  );
  return (
    <div className="rv-workspace" ref={page}>
      <header className="rv-header">
        <IconButton key={backLabel} autoFocus label={backLabel ?? t('review.back')} onClick={back}>
          <Icons.ArrowLeft size={16} />
        </IconButton>
        <h2 className="min-w-0 truncate font-semibold" title={title}>
          {title}
        </h2>
        {round !== undefined && <span className="td-round">{t('results.round', { number: round })}</span>}
        {tools}
        {actions && <div className="rv-page-actions">{actions}</div>}
      </header>
      {children}
    </div>
  );
}
