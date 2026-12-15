import type { TaskRecord, WorkflowDefinition } from '@yes-chef/core/api';
import { useEffect, useRef } from 'react';
import { taskTriggerText } from '../../tasks/model';
import { useT } from '../../i18n';
import { TaskStateIcon } from '../../tasks';
import { stateCaption, stateTone } from '../../status';
import { WorkflowIcon } from '../../workflow/WorkflowIcon';
import { Icons } from '../../ui';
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
  const workflow = definition?.name.trim() || task.workflow;
  const triggerName = definition?.triggers.find((trigger) => trigger.id === task.trigger.id)?.name?.trim();
  const inputLabel = [t('task.taskStart'), triggerName].filter(Boolean).join(' · ');
  const list = useRef<HTMLOListElement>(null);
  useEffect(() => {
    list.current
      ?.querySelector<HTMLElement>('[aria-current="step"]')
      ?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
  }, [selected]);
  return (
    <nav className="td-step-nav flex min-h-0 flex-1 flex-col" aria-label={t('task.steps')}>
      <div className="td-workflow flex min-h-[45px] shrink-0 items-center gap-2 px-4.5 py-0 text-w-fg-2">
        <WorkflowIcon plain icon={definition?.ui?.icon} size={16} />
        <span className="sr-only">{t('task.workflow')}</span>
        <strong className="truncate text-[13px] font-semibold" title={workflow}>
          {workflow}
        </strong>
      </div>
      <ol ref={list} className="td-steps w-scroll">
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
          const attempt = step.attempt && step.attempt > 1 ? t('task.attempt', { number: step.attempt }) : null;
          return (
            <li key={step.key}>
              <button
                type="button"
                className="td-step relative"
                data-tone={tone}
                aria-label={`${name} ${state}${attempt ? ' · ' + attempt : ''}`}
                aria-current={selected === step.key ? 'step' : undefined}
                onClick={() => onSelect(step.key)}
              >
                <span className="td-step-mark">
                  {current && !first ? <TaskStateIcon task={task} animate /> : <Icon size={14} />}
                </span>
                <span className="truncate font-[550]" title={name}>
                  {name}
                </span>
                <span className="td-step-state">
                  <span>{state}</span>
                  {attempt ? <span className="td-step-attempt text-w-fg-3">{attempt}</span> : null}
                </span>
              </button>
            </li>
          );
        })}
      </ol>
    </nav>
  );
}
