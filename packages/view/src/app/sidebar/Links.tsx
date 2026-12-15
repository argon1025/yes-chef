import type { TaskRecord, WorkflowSummary } from '@yes-chef/core/api';
import { useChats } from '../../api';
import { useT } from '../../i18n';
import { Link, type LinkProps } from '../../router';
import { workflowTitle } from '../../workflow';
import { CHAT_STATUS_TONE, STATUS_TONE, stateLabel, stateTone, stateCaption, isBusy } from '../../status';
import { WorkflowIcon } from '../../workflow/WorkflowIcon';
import { type Tone, Icons } from '../../ui';

const pages = { home: Icons.LayoutDashboard, chats: Icons.Sparkles, settings: Icons.Settings, plugins: Icons.Puzzle };

function Count({ count, tone }: { count: number; tone?: Tone }) {
  return count > 0 ? (
    <span className="w-side-count">
      {tone && <i className="w-dot" data-tone={tone} />}
      {count}
    </span>
  ) : null;
}

interface PageProps {
  name: keyof typeof pages;
  current: boolean;
  count?: number;
  tone?: Tone;
}
export function PageLink({ name, current, count = 0, tone }: PageProps) {
  const t = useT();
  const Icon = pages[name];
  const label = t(`nav.${name}`);
  const described = count ? label + ', ' + t(name === 'chats' ? 'nav.chatsBusy' : 'nav.active', { count }) : label;
  return (
    <Link to={{ name }} className="w-side-row" aria-current={current ? 'page' : undefined} aria-label={described}>
      <Icon size={16} className="shrink-0" />
      {name === 'home' || name === 'chats' ? <span className="min-w-0 flex-1 truncate">{label}</span> : label}
      <Count count={count} tone={tone} />
    </Link>
  );
}

export function ChatsLink({ current }: { current: boolean }) {
  const busy = useChats().data?.filter((chat) => isBusy(chat.status)) ?? [];
  const tone = busy.some((chat) => chat.status === 'approval') ? CHAT_STATUS_TONE.approval : CHAT_STATUS_TONE.running;
  return <PageLink name="chats" current={current} count={busy.length} tone={tone} />;
}

type WorkflowProps = Omit<LinkProps, 'to'> & { workflow: WorkflowSummary; current: boolean; active?: number };
export function WorkflowLink({ workflow, current, active = 0, ...link }: WorkflowProps) {
  const t = useT();
  const { id, error, icon } = workflow;
  const name = workflowTitle(workflow);
  const label = [name, error !== undefined && t('nav.unreadable'), active > 0 && t('nav.active', { count: active })]
    .filter(Boolean)
    .join(', ');
  return (
    <Link
      {...link}
      to={{ name: 'workflow', id }}
      className="w-side-row"
      aria-current={current ? 'page' : undefined}
      aria-label={label}
      title={error !== undefined ? t('nav.unreadableTitle', { error }) : name}
    >
      {error !== undefined ? (
        <Icons.TriangleAlert size={13} className="shrink-0 text-w-red" />
      ) : (
        <WorkflowIcon plain icon={icon} />
      )}
      <span className="min-w-0 flex-1 truncate">{name}</span>
      <Count count={active} tone={STATUS_TONE.running} />
    </Link>
  );
}

export function TaskLink({ task, workflow }: { task: TaskRecord; workflow?: string }) {
  const t = useT();
  const { reason, title } = task;
  const status = stateLabel(t, task);
  const search = workflow !== undefined;
  const caption =
    workflow ?? (reason === 'question' || reason === 'review' ? t(`reason.${reason}`) : stateCaption(t, task));
  return (
    <Link
      to={{ name: 'workflow', id: task.workflow, task: task.id }}
      className={search ? 'w-side-row' : 'w-side-row w-side-sub'}
      data-tone={stateTone(task)}
      aria-label={search ? t('nav.searchTask', { title, status, workflow }) : t('nav.taskRow', { title, status })}
      title={search ? status : [title, status, task.message].filter(Boolean).join('\n')}
    >
      <i className="w-dot" />
      <span className="min-w-0 flex-1 truncate">{title}</span>
      <span className={search ? 'max-w-[40%] shrink-0 truncate text-w-sm text-w-fg-3' : 'w-side-status'}>
        {caption}
      </span>
    </Link>
  );
}
