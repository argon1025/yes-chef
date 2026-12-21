import type { TaskRecord, WorkflowDefinition } from '@yes-chef/core/api';
import { useState } from 'react';
import { useLanguage, useT } from '../../i18n';
import { stateCaption, stateDetail, stateLabel, stateTone } from '../../status';
import { TaskStateIcon } from '../../tasks';
import { formatDateTime, formatDuration, taskTriggerText } from '../../tasks/model';
import { Badge, IconButton, Icons } from '../../ui';
import { WorkflowIcon } from '../../workflow/WorkflowIcon';
import type { Step } from './steps';

interface TaskSummaryProps {
  task: TaskRecord;
  definition?: WorkflowDefinition;
  step: Step;
  live: boolean;
}

export function TaskSummary({ task, definition, step, live }: TaskSummaryProps) {
  const t = useT();
  const language = useLanguage();
  const [expanded, setExpanded] = useState(true);
  const detail = stateDetail(t, task);
  const agent =
    step.type === 'agent' &&
    [step.agent, step.model, step.continued && t('task.sessionContinue')].filter(Boolean).join(' · ');
  const duration = step.record && Date.parse(step.record.endedAt) - Date.parse(step.record.startedAt);
  return (
    <div className="w-detail-summary w-scroll">
      <div className="flex items-center gap-2">
        <WorkflowIcon icon={definition?.ui?.icon} size={34} />
        <Badge tone={stateTone(task)} className="ml-auto" title={stateLabel(t, task)}>
          <TaskStateIcon task={task} />
          {stateCaption(t, task)}
        </Badge>
        <IconButton label={t('task.summary')} aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
          {expanded ? <Icons.ChevronUp /> : <Icons.ChevronDown />}
        </IconButton>
      </div>
      <h2
        className="mt-3 line-clamp-2 text-[20px] leading-snug font-semibold tracking-tight wrap-anywhere"
        title={task.title}
      >
        {task.title}
      </h2>
      {detail && (
        <p
          className="w-scroll mt-2 max-h-28 overflow-y-auto wrap-anywhere whitespace-pre-wrap text-w-fg-2"
          data-tone={stateTone(task)}
        >
          {task.status !== 'finished' && <strong className="mr-2 font-medium text-(--tone)">{t('task.reason')}</strong>}
          {detail}
        </p>
      )}
      {expanded && (
        <dl>
          <dt>{t(live && task.status !== 'finished' ? 'task.currentStep' : 'task.selectedStep')}</dt>
          <dd>
            {step.name || t('task.taskStart')}
            {step.round ? ' · ' + t('results.round', { number: step.round }) : ''}
          </dd>
          {agent && (
            <>
              <dt>{t('nodeType.agent')}</dt>
              <dd className="text-balance break-keep">{agent}</dd>
            </>
          )}
          {step.type && !agent && (
            <>
              <dt>{t('task.node')}</dt>
              <dd>{t(`nodeType.${step.type}`)}</dd>
            </>
          )}
          {duration !== undefined && duration >= 1000 && (
            <>
              <dt>{t('task.stepDuration')}</dt>
              <dd>{formatDuration(duration, t)}</dd>
            </>
          )}
          <dt>{t('trigger.on')}</dt>
          <dd>{taskTriggerText(task.trigger, t)}</dd>
          <dt>{t('task.createdAt')}</dt>
          <dd>
            <time dateTime={task.createdAt}>{formatDateTime(task.createdAt, language)}</time>
          </dd>
        </dl>
      )}
    </div>
  );
}
