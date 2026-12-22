import { Activity, createContext, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { matches, resultItems, type Source } from './source';
import { FileWorkspace } from '../../../files';
import { useT } from '../../../i18n';
import { IconButton, Icons } from '../../../ui';
import { Viewer } from './Viewer';

const Inspection = createContext<((source: Source) => void) | null>(null);

export function useInspect() {
  const inspect = useContext(Inspection);
  if (!inspect) throw new Error('A result preview needs a task workspace.');
  return inspect;
}

// Keep the composition form, filters and scroll positions mounted while previewing one result in the same task.
export function ResultPreviews({ task, children }: { task: string; children: ReactNode }) {
  const [opened, show] = useState<Source>();
  const trigger = useRef<HTMLElement | null>(null);
  function inspect(source: Source) {
    trigger.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    show(source);
  }
  function close() {
    show(undefined);
    requestAnimationFrame(() => trigger.current?.focus({ preventScroll: true }));
  }
  return (
    <>
      <Activity mode={opened ? 'hidden' : 'visible'}>
        <FileWorkspace owner="tasks" id={task}>
          <Inspection value={inspect}>{children}</Inspection>
        </FileWorkspace>
      </Activity>
      {opened && <Inspect task={task} initial={opened} back={close} />}
    </>
  );
}

function Inspect({ task, initial, back }: { task: string; initial: Source; back(): void }) {
  const t = useT();
  useEffect(() => {
    function escape(event: KeyboardEvent) {
      if (
        event.key !== 'Escape' ||
        event.defaultPrevented ||
        event.isComposing ||
        document.querySelector('[aria-modal="true"]')
      )
        return;
      event.preventDefault();
      back();
    }
    document.addEventListener('keydown', escape, true);
    return () => document.removeEventListener('keydown', escape, true);
  }, [back]);
  const { record } = initial;
  const items = useMemo(() => {
    const results = resultItems([record]);
    return results.some((item) => matches(item.ref, initial.ref)) ? results : [initial];
  }, [record, initial]);
  const [ref, navigate] = useState(initial.ref);
  const source = items.find((item) => matches(item.ref, ref)) ?? initial;
  return (
    <div className="rv-workspace">
      <header className="rv-header">
        <IconButton label={t('review.back')} onClick={back}>
          <Icons.ArrowLeft />
        </IconButton>
        <h2 className="truncate font-semibold">{record.nodeName}</h2>
        {record.round && <span className="td-round">{t('results.round', { number: record.round.number })}</span>}
      </header>
      <Viewer task={task} items={items} source={source} navigate={navigate} />
    </div>
  );
}
