import type { WorkflowSummary } from '@yes-chef/core/api';
import { useEffect, useEffectEvent, useRef, useState, type HTMLAttributes } from 'react';
import { Icons } from '../../ui';
import type { Side } from './groups';
import { workflowTitle } from '../../workflow';
import { WorkflowIcon } from '../../workflow/WorkflowIcon';

type Item = { kind: 'workflow'; workflow: WorkflowSummary } | { kind: 'group'; name: string };
type Target =
  | { kind: 'create' }
  | { kind: 'folder'; name: string }
  | { kind: 'row'; id: string; side: Side }
  | { kind: 'group'; name: string; side: Side };
type Press = { item: Item; pointerId: number; x: number; y: number };

function targetAt(item: Item, x: number, y: number): Target | undefined {
  const element = document.elementFromPoint(x, y);
  if (!element) return;
  const side = (row: HTMLElement): Side => {
    const { top, height } = row.getBoundingClientRect();
    return y < top + height / 2 ? 'before' : 'after';
  };
  const folder = element.closest<HTMLElement>('[data-workflow-group]');
  const name = folder?.dataset.workflowGroup;
  if (item.kind === 'group') {
    if (folder && name && name !== item.name)
      return { kind: 'group', name, side: side(folder.querySelector<HTMLElement>('.wg-heading') ?? folder) };
    return;
  }
  if (element.closest('[data-new-workflow-group]')) return { kind: 'create' };
  const row = element.closest<HTMLElement>('[data-workflow-row]');
  const id = row?.dataset.workflowRow;
  if (row && id) return id === item.workflow.id ? undefined : { kind: 'row', id, side: side(row) };
  if (name !== undefined) return { kind: 'folder', name };
}

/** Only treat as drag when moved more than 5px after a link is pressed. */
export function useWorkflowDrag(onDrop: (item: Item, target: Target) => void) {
  const [press, setPress] = useState<Press>();
  const preview = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const [dragged, setDragged] = useState<Item | null>(null);
  const [over, setOver] = useState<Target>();
  const ignoreClick = useRef(false);
  const drop = useEffectEvent(onDrop);

  // Detects release from other elements before pointer capture ends. Tracks only within the window while being
  // held.
  useEffect(() => {
    if (!press) return;
    const { item, pointerId } = press;
    const controller = new AbortController();
    const { signal } = controller;
    let { x, y } = press;
    let frame: number | undefined;

    function cancel() {
      controller.abort();
      setPress(undefined);
      setDragged(null);
      setOver(undefined);
    }
    function scroll() {
      const box = list.current;
      if (!box) return;
      const { top, bottom, left, right } = box.getBoundingClientRect();
      if (x >= left && x <= right && y >= top && y <= bottom) {
        const direction = y < top + 28 ? -1 : y > bottom - 28 ? 1 : 0;
        if (direction) {
          const before = box.scrollTop;
          box.scrollTop += direction * 7;
          if (box.scrollTop !== before) setOver(targetAt(item, x, y));
        }
      }
      frame = requestAnimationFrame(scroll);
    }
    function track(event: PointerEvent) {
      if (event.pointerId !== pointerId) return;
      if (event.type !== 'pointermove') {
        cancel();
        if (frame === undefined || event.type !== 'pointerup') return;
        const target = targetAt(item, event.clientX, event.clientY);
        if (target !== undefined) drop(item, target);
        return;
      }
      if (frame === undefined) {
        if (Math.hypot(event.clientX - x, event.clientY - y) < 5) return;
        ignoreClick.current = true;
        setDragged(item);
        frame = requestAnimationFrame(scroll);
      }
      x = event.clientX;
      y = event.clientY;
      if (preview.current) preview.current.style.transform = `translate3d(${x + 12}px,${y + 10}px,0)`;
      setOver(targetAt(item, x, y));
    }
    for (const type of ['pointermove', 'pointerup', 'pointercancel', 'lostpointercapture'] as const) {
      window.addEventListener(type, track, { capture: true, signal });
    }
    window.addEventListener(
      'keydown',
      (event) => {
        if (event.key === 'Escape') cancel();
      },
      { capture: true, signal },
    );
    window.addEventListener('blur', cancel, { signal });
    return () => {
      controller.abort();
      if (frame !== undefined) cancelAnimationFrame(frame);
    };
  }, [press]);

  function handlers(item: Item, disabled: boolean): HTMLAttributes<HTMLElement> {
    return {
      draggable: false,
      onPointerDown(event) {
        if (press) return;
        ignoreClick.current = false;
        if (disabled || event.button !== 0 || event.ctrlKey || event.metaKey || event.pointerType === 'touch') return;
        setPress({ item, pointerId: event.pointerId, x: event.clientX, y: event.clientY });
        event.currentTarget.setPointerCapture?.(event.pointerId);
      },
      onClick(event) {
        if (ignoreClick.current && event.detail) event.preventDefault();
        ignoreClick.current = false;
      },
    };
  }

  return {
    dragged,
    over,
    list,
    handlers,
    preview: (
      <div className="wg-drag" ref={preview} aria-hidden="true">
        {dragged && (
          <>
            {dragged.kind === 'group' ? (
              <Icons.Folder size={16} />
            ) : (
              <WorkflowIcon plain icon={dragged.workflow.icon} />
            )}
            <span className="truncate">
              {dragged.kind === 'group' ? dragged.name : workflowTitle(dragged.workflow)}
            </span>
          </>
        )}
      </div>
    ),
  };
}
