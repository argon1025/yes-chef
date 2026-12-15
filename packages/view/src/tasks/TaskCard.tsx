import type { AgentInfo, TaskLast, TaskReason, TaskRecord } from '@yes-chef/core/api';
import { useId, type ComponentType } from 'react';
import { useLanguage, useT } from '../i18n';
import { Link, type Route } from '../router';
import { displayReason, stateCaption, stateLabel, stateTone } from '../status';
import { Icons } from '../ui';
import * as format from './format';
import { needsAttention } from './status';

const SEGMENT_MAX = 12;

const LAST_ICON: Record<TaskLast['kind'], ComponentType<Icons.LucideProps>> = {
  text: Icons.MessageSquare,
  tool: Icons.SquareTerminal,
  subagent: Icons.GitFork,
  approval: Icons.ShieldCheck,
  plugin: Icons.Puzzle,
  user: Icons.User,
};

const REASON_ICON: Record<TaskReason, ComponentType<Icons.LucideProps>> = {
  question: Icons.MessageSquare,
  approval: Icons.ShieldCheck,
  review: Icons.CircleCheck,
  error: Icons.TriangleAlert,
  undeclared: Icons.TriangleAlert,
  interrupted: Icons.Pause,
  done: Icons.CircleCheck,
  closed: Icons.Pause,
};

/** The same icon is used for the same reason in both nodes and the workbench */
export function TaskStateIcon({ task, animate = false }: { task: TaskRecord; animate?: boolean }) {
  if (animate && task.status === 'running') return <Icons.LoaderCircle size={14} className="w-spin" />;
  const reason = displayReason(task);
  const Icon = reason ? REASON_ICON[reason] : task.status === 'running' ? Icons.Activity : Icons.Clock;
  return <Icon size={14} />;
}

interface TaskCardProps {
  agents: AgentInfo[] | undefined;
  now: number;
  task: TaskRecord;
  to: Route;
  workflowName?: string;
}

export function TaskCard({ task, to, workflowName, now, agents }: TaskCardProps) {
  const t = useT();
  const id = useId();
  const status = stateLabel(t, task);
  const progress = format.progressOf(task);
  const node = task.current?.nodeName.trim() || undefined;
  const model = task.current?.model;
  // In external response waiting states, no text is shown—only the node name and elapsed time are displayed
  const message = task.message?.trim() || undefined;
  const where = node ? (progress ? t('tasks.stepLabel', { node, ...progress }) : node) : undefined;
  const describedBy = task.last || message ? `${id}-message ${id}-meta` : `${id}-meta`;
  return (
    <Link
      to={to}
      className="tk-card"
      data-tone={stateTone(task)}
      data-attention={needsAttention(task) || undefined}
      aria-label={[task.title, status, where, workflowName].filter(Boolean).join(', ')}
      aria-describedby={describedBy}
    >
      <span className="flex min-w-0 items-center gap-2">
        <span className="min-w-0 flex-1 truncate text-w-md font-semibold" title={task.title}>
          {task.title}
        </span>
        <span className="tk-state" title={status}>
          <TaskStateIcon task={task} />
          {stateCaption(t, task)}
        </span>
      </span>
      {message ? (
        <span id={`${id}-message`} className="tk-card-reason truncate text-[13px] text-w-fg-2" title={message}>
          {message}
        </span>
      ) : task.last ? (
        <LastEvent id={`${id}-message`} last={task.last} now={now} />
      ) : null}
      <span className="flex min-w-0 items-center gap-[5px] text-[12px] text-w-fg-3">
        {workflowName && (
          <span className="truncate" title={workflowName}>
            {workflowName}
          </span>
        )}
        {workflowName && node && <Icons.ChevronRight size={12} className="shrink-0" />}
        {node && (
          <span className="truncate" title={node}>
            {node}
          </span>
        )}
        {node && progress && (
          <>
            <span className="shrink-0">· {t('tasks.step', { ...progress })}</span>
            <ProgressMeter progress={progress} />
          </>
        )}
        <span
          id={`${id}-meta`}
          className="tk-card-meta ml-auto flex min-w-0 items-center overflow-hidden pl-[5px] whitespace-nowrap"
        >
          <span title={t('tasks.elapsed')}>{format.formatDuration(now - Date.parse(task.createdAt), t)}</span>
          <span>
            {task.trigger.selection?.mode === 'batch'
              ? format.taskTriggerText(task.trigger, t)
              : t(`triggerOn.${task.trigger.on}`)}
          </span>
          {model ? (
            <span data-shrink="" title={t('agent.model')}>
              {format.modelLabel(agents, task.current?.agent, model)}
            </span>
          ) : null}
          {task.costUsd !== undefined ? (
            <span title={t('tasks.cost.title')}>{format.formatCost(task.costUsd)}</span>
          ) : null}
        </span>
      </span>
    </Link>
  );
}

function ProgressMeter({ progress }: { progress: format.ProgressPosition }) {
  const { done, position, total } = progress;
  // After completion, if a task is paused, it now resides in the current node's cell, and there is no cell
  // available for the current task
  const current = position > done;
  if (total <= SEGMENT_MAX) {
    return (
      <span className="tk-meter" aria-hidden="true">
        {Array.from({ length: total }, (_, index) => (
          <span
            key={index}
            className="tk-meter-seg min-w-0 flex-1 rounded-[2px] bg-w-line-2 data-[state=done]:bg-w-fg-2"
            data-state={index < done ? 'done' : index === done && current ? 'current' : 'rest'}
          />
        ))}
      </span>
    );
  }
  const step = 100 / total;
  return (
    <span className="tk-meter overflow-hidden rounded-[3px] bg-w-line-2" data-continuous="" aria-hidden="true">
      <span className="tk-meter-fill absolute inset-y-0 left-0 bg-w-fg-2" style={{ width: `${done * step}%` }} />
      {current ? (
        <span
          className="tk-meter-now absolute top-0 bottom-0 min-w-1"
          style={{ left: `${done * step}%`, width: `${step}%` }}
        />
      ) : null}
    </span>
  );
}

function LastEvent({ id, last, now }: { id: string; last: TaskLast; now: number }) {
  const t = useT();
  const language = useLanguage();
  const Icon = LAST_ICON[last.kind];
  const text = format.lastText(last, t);
  const empty = last.kind === 'text' && last.text.trim() === '';
  return (
    <span id={id} className="flex min-w-0 items-center gap-1.5 text-[13px] text-w-fg-2">
      <Icon size={13} className="shrink-0 text-[12px] text-w-fg-3" />
      <span className="sr-only">{t(`tasks.last.kind.${last.kind}`)}: </span>
      <span className={empty ? 'min-w-0 flex-1 truncate text-w-fg-3' : 'min-w-0 flex-1 truncate'} title={text}>
        {text}
      </span>
      <time
        dateTime={last.at}
        title={format.formatDateTime(last.at, language)}
        className="shrink-0 text-[12px] text-w-fg-3"
      >
        {format.formatRelative(last.at, now, t, language)}
      </time>
    </span>
  );
}
