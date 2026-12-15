import type { WorkflowSummary } from '@yes-chef/core/api';
import { useEffect, useEffectEvent, useRef, useState, type HTMLAttributes } from 'react';
import { workflowTitle } from '../../workflow';
import { WorkflowIcon } from '../../workflow/WorkflowIcon';

type Press = { workflow: WorkflowSummary; pointerId: number; x: number; y: number };

// String: group name, empty string: ungroup, null: new group, undefined: outside target.
function targetAt(x: number, y: number) {
  const target = document
    .elementFromPoint(x, y)
    ?.closest<HTMLElement>('[data-workflow-group], [data-new-workflow-group]');
  if (!target) return undefined;
  return target.dataset.workflowGroup ?? null;
}

/** Only treat as drag when moved more than 5px after a link is pressed. */
export function useWorkflowDrag(onDrop: (workflow: WorkflowSummary, target: string | null) => void) {
  const [press, setPress] = useState<Press>();
  const preview = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const [dragged, setDragged] = useState<WorkflowSummary | null>(null);
  const [over, setOver] = useState<string | null>();
  const ignoreClick = useRef(false);
  const drop = useEffectEvent(onDrop);

  // Detects release from other elements before pointer capture ends. Tracks only within the window while being
  // held.
  useEffect(() => {
    if (!press) return;
    const { workflow, pointerId } = press;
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
          box.scrollTop += direction * 7;
          setOver(targetAt(x, y));
        }
      }
      frame = requestAnimationFrame(scroll);
    }
    function track(event: PointerEvent) {
      if (event.pointerId !== pointerId) return;
      if (event.type !== 'pointermove') {
        cancel();
        if (frame === undefined || event.type !== 'pointerup') return;
        const target = targetAt(event.clientX, event.clientY);
        if (target !== undefined) drop(workflow, target);
        return;
      }
      if (frame === undefined) {
        if (Math.hypot(event.clientX - x, event.clientY - y) < 5) return;
        ignoreClick.current = true;
        setDragged(workflow);
        frame = requestAnimationFrame(scroll);
      }
      x = event.clientX;
      y = event.clientY;
      if (preview.current) preview.current.style.transform = `translate3d(${x + 12}px,${y + 10}px,0)`;
      setOver(targetAt(x, y));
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

  function handlers(workflow: WorkflowSummary, disabled: boolean): HTMLAttributes<HTMLAnchorElement> {
    return {
      draggable: false,
      onPointerDown(event) {
        if (press) return;
        ignoreClick.current = false;
        if (disabled || event.button !== 0 || event.ctrlKey || event.metaKey || event.pointerType === 'touch') return;
        setPress({ workflow, pointerId: event.pointerId, x: event.clientX, y: event.clientY });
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
            <WorkflowIcon plain icon={dragged.icon} />
            <span className="truncate">{workflowTitle(dragged)}</span>
          </>
        )}
      </div>
    ),
  };
}
