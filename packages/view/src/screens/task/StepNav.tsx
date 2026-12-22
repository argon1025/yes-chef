import type { TaskRecord, WorkflowDefinition } from '@yes-chef/core/api';
import { useLayoutEffect, useRef, useState } from 'react';
import { taskTriggerText } from '../../tasks/model';
import { useT } from '../../i18n';
import { TaskStateIcon } from '../../tasks';
import { stateCaption, stateTone } from '../../status';
import { IconButton, Icons, reducedMotion } from '../../ui';
import type { Step } from './steps';

interface StepNavProps {
  task: TaskRecord;
  definition?: WorkflowDefinition;
  steps: Step[];
  active: string;
  selected: string;
  onSelect: (key: string) => void;
}

const RUN_ICONS = { done: Icons.Check, failed: Icons.TriangleAlert, cancelled: Icons.Square };
const RUN_TONES = { done: 'green', failed: 'red', cancelled: 'grey' };

export function StepNav({ task, definition, steps, active, selected, onSelect }: StepNavProps) {
  const t = useT();
  const triggerName = definition?.triggers.find((trigger) => trigger.id === task.trigger.id)?.name?.trim();
  const inputLabel = [t('task.taskStart'), triggerName].filter(Boolean).join(' · ');
  const list = useRef<HTMLOListElement>(null);
  const drag = useRef<{ id: number; x: number; left: number } | null>(null);
  const dragged = useRef(false);
  const [edges, setEdges] = useState({ before: false, after: false });
  useLayoutEffect(() => {
    const element = list.current;
    const nav = element?.parentElement;
    if (!element || !nav) return;
    const measure = () => {
      // Compare the full strip with the nav so the paging buttons never create their own overflow.
      const overflow = element.scrollWidth > nav.clientWidth + 1;
      const before = overflow && element.scrollLeft > 1;
      const after = overflow && element.scrollLeft + element.clientWidth + 1 < element.scrollWidth;
      setEdges((last) => (last.before === before && last.after === after ? last : { before, after }));
    };
    const reveal = () => {
      element
        .querySelector<HTMLElement>('[aria-current="step"]')
        ?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
      measure();
    };
    const wheel = (event: WheelEvent) => {
      if (
        event.ctrlKey ||
        event.metaKey ||
        event.shiftKey ||
        Math.abs(event.deltaX) >= Math.abs(event.deltaY) ||
        element.scrollWidth <= element.clientWidth
      )
        return;
      // Pass horizontal gestures through to the browser. Convert vertical wheel units to pixels.
      const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? element.clientWidth : 1;
      const left = element.scrollLeft;
      element.scrollLeft += event.deltaY * unit;
      if (element.scrollLeft !== left) event.preventDefault();
    };
    reveal();
    element.addEventListener('scroll', measure);
    element.addEventListener('wheel', wheel, { passive: false });
    const observer = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(reveal) : null;
    observer?.observe(element);
    return () => {
      observer?.disconnect();
      element.removeEventListener('scroll', measure);
      element.removeEventListener('wheel', wheel);
    };
  }, [selected, steps.length]);
  const scroll = (direction: number) => {
    const element = list.current;
    if (element)
      element.scrollBy({
        left: direction * element.clientWidth * 0.8,
        behavior: reducedMotion() ? 'instant' : 'smooth',
      });
  };
  const overflow = edges.before || edges.after;
  const endDrag = () => {
    drag.current = null;
  };
  return (
    <nav className="td-step-nav" aria-label={t('task.steps')}>
      {overflow && (
        <IconButton label={t('task.earlierSteps')} disabled={!edges.before} onClick={() => scroll(-1)}>
          <Icons.ChevronLeft size={14} />
        </IconButton>
      )}
      <ol
        ref={list}
        className="td-steps w-scroll"
        data-before={edges.before || undefined}
        data-after={edges.after || undefined}
        onPointerDown={(event) => {
          dragged.current = false;
          if (!overflow || event.pointerType !== 'mouse' || event.button !== 0) return;
          const row = event.currentTarget;
          drag.current = { id: event.pointerId, x: event.clientX, left: row.scrollLeft };
          // Capture on the original button so an ordinary press still activates that step.
          const target = event.target instanceof Element ? event.target.closest('button') : null;
          (target ?? row).setPointerCapture?.(event.pointerId);
        }}
        onPointerMove={(event) => {
          const start = drag.current;
          if (!start || event.pointerId !== start.id) return;
          const distance = start.x - event.clientX;
          if (!dragged.current && Math.abs(distance) < 5) return;
          dragged.current = true;
          event.currentTarget.scrollLeft = start.left + distance;
        }}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
        onLostPointerCapture={endDrag}
        onClickCapture={(event) => {
          if (dragged.current && event.detail > 0) event.stopPropagation();
          dragged.current = false;
        }}
      >
        {steps.map((step) => {
          const first = step.key === 'task';
          const current = step.key === active && task.status !== 'finished';
          const status = step.record?.status;
          const tone = first ? 'grey' : current ? stateTone(task) : status ? RUN_TONES[status] : 'grey';
          const Icon = first ? Icons.Flag : status ? RUN_ICONS[status] : Icons.Clock;
          const name = first ? inputLabel : step.name || t('task.node');
          const state = first
            ? taskTriggerText(task.trigger, t)
            : current
              ? stateCaption(t, task)
              : status
                ? t(`task.run.${status}`)
                : t('task.record');
          const roundLabel = step.round ? t('results.round', { number: step.round }) : null;
          return (
            <li key={step.key}>
              <button
                type="button"
                className="td-step relative"
                data-tone={tone}
                aria-label={`${name} ${state}${roundLabel ? ' · ' + roundLabel : ''}`}
                aria-current={selected === step.key ? 'step' : undefined}
                onClick={() => onSelect(step.key)}
              >
                <span className="td-step-mark">
                  {current && !first ? <TaskStateIcon task={task} /> : <Icon size={14} />}
                </span>
                <span className="truncate font-[550]" title={name}>
                  {name}
                </span>
                {roundLabel && <span className="shrink-0 text-w-sm text-w-fg-3">{roundLabel}</span>}
              </button>
            </li>
          );
        })}
      </ol>
      {overflow && (
        <IconButton label={t('task.laterSteps')} disabled={!edges.after} onClick={() => scroll(1)}>
          <Icons.ChevronRight size={14} />
        </IconButton>
      )}
    </nav>
  );
}
