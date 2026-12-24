import type { TaskRecord } from '@yes-chef/core/api';
import { useState, type ReactNode } from 'react';
import { useLanguage, useT } from '../../i18n';
import { stateCaption, stateDetail, stateLabel, stateTone } from '../../status';
import { TaskStateIcon } from '../../tasks';
import { formatDateTime, formatDuration, taskTriggerText } from '../../tasks/model';
import { Badge, Icons } from '../../ui';
import { StepField, StepFields } from './StepCard';
import type { Step } from './steps';

interface TaskSummaryProps {
  task: TaskRecord;
  children: ReactNode;
  close: ReactNode;
  step: Step;
  live: boolean;
}

export function TaskSummary({ task, children, close, step, live }: TaskSummaryProps) {
  const t = useT();
  const language = useLanguage();
  const [expanded, setExpanded] = useState(false);
  const detail = stateDetail(t, task);
  const agent =
    step.type === 'agent' &&
    [step.agent, step.model, step.effort, step.continued && t('task.sessionContinue')].filter(Boolean).join(' · ');
  const duration = step.record && Date.parse(step.record.endedAt) - Date.parse(step.record.startedAt);
  return (
    <>
      <div className="td-summary-title">
        <h1 className="min-w-0 flex-1">
          <button
            type="button"
            className="td-title w-focus"
            title={task.title}
            aria-description={t('task.summary')}
            aria-expanded={expanded}
            onClick={() => setExpanded(!expanded)}
          >
            <span className="truncate">{task.title}</span>
            <Icons.ChevronDown size={15} />
          </button>
        </h1>
        {children}
        <div className="td-close">{close}</div>
      </div>
      {(detail || expanded) && (
        <div className="td-summary w-scroll">
          {detail && (
            <p className="wrap-anywhere whitespace-pre-wrap text-w-fg-2" data-tone={stateTone(task)}>
              {task.status !== 'finished' && (
                <strong className="mr-2 font-medium text-(--tone)">{t('task.reason')}</strong>
              )}
              {detail}
            </p>
          )}
          {expanded && (
            <StepFields>
              <StepField label={t('task.statusChange')}>
                <Badge tone={stateTone(task)} title={stateLabel(t, task)}>
                  <TaskStateIcon task={task} />
                  {stateCaption(t, task)}
                </Badge>
              </StepField>
              <StepField label={t(live && task.status !== 'finished' ? 'task.currentStep' : 'task.selectedStep')}>
                {step.name || t('task.taskStart')}
                {step.round ? ' · ' + t('results.round', { number: step.round }) : ''}
              </StepField>
              {agent && <StepField label={t('nodeType.agent')}>{agent}</StepField>}
              {step.type && !agent && <StepField label={t('task.node')}>{t(`nodeType.${step.type}`)}</StepField>}
              {duration !== undefined && duration >= 1000 && (
                <StepField label={t('task.stepDuration')}>{formatDuration(duration, t)}</StepField>
              )}
              <StepField label={t('trigger.on')}>{taskTriggerText(task.trigger, t)}</StepField>
              <StepField label={t('task.createdAt')}>
                <time dateTime={task.createdAt}>{formatDateTime(task.createdAt, language)}</time>
              </StepField>
            </StepFields>
          )}
        </div>
      )}
    </>
  );
}
