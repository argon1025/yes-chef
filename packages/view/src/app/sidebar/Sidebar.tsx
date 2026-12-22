import type { WorkflowSummary } from '@yes-chef/core/api';
import { useMemo, useState, useSyncExternalStore } from 'react';
import { useTasks, useUpdateConfig, useWorkflows } from '../../api';
import { errorText, useT } from '../../i18n';
import { useRoute } from '../../router';
import { QUICK_THEMES, useTheme } from '../../theme';
import { Alert, Icons } from '../../ui';
import { PageLink, ChatsLink } from './Links';
import { ConnectionIndicator, UpdateIndicator } from '../indicators';
import { WorkflowSection } from './WorkflowSection';
import { WorkflowSearch } from './WorkflowSearch';
import { AgentUsageBar } from './AgentUsageBar';
import { summarizeTasks } from './tasks';
import './sidebar.css';

const NO_WORKFLOWS: readonly WorkflowSummary[] = [];

const narrowScreen = window.matchMedia?.('(max-width: 600px)');
function watchWidth(refresh: () => void) {
  narrowScreen?.addEventListener('change', refresh);
  return () => narrowScreen?.removeEventListener('change', refresh);
}

const SIDEBAR_KEY = 'yes-chef.sidebar.compact';
function initialCompact() {
  try {
    return localStorage.getItem(SIDEBAR_KEY) === 'true';
  } catch {
    return false;
  }
}

export function Sidebar() {
  const t = useT();
  const route = useRoute();
  const page = route.name;
  const currentWorkflow =
    route.name === 'workflow' || route.name === 'workflow-tasks' || route.name === 'workflow-edit'
      ? route.id
      : undefined;
  const workflows = useWorkflows();
  const tasks = useTasks();
  const currentTask =
    route.name === 'task'
      ? tasks.data?.find((task) => task.id === route.task && task.workflow === route.id)
      : undefined;
  const summary = useMemo(() => (tasks.data ? summarizeTasks(tasks.data) : undefined), [tasks.data]);
  const narrow = useSyncExternalStore(watchWidth, () => narrowScreen?.matches === true);
  const [preferred, setCompact] = useState(initialCompact);
  const [expandedTask, expandTask] = useState<string>();
  const slim = page === 'task' && narrow;
  const compact = slim ? expandedTask !== route.task : preferred;
  const toggleLabel = t(compact ? 'nav.expand' : 'nav.collapse');
  function toggleSidebar() {
    if (slim) return expandTask(compact ? route.task : undefined);
    try {
      localStorage.setItem(SIDEBAR_KEY, String(!compact));
    } catch {
      // Keep the local toggle available when storage is disabled.
    }
    setCompact(!compact);
  }
  return (
    <nav className="w-side" data-compact={compact || undefined} aria-label={t('nav.label')}>
      <div className="w-side-brand group flex h-11.5 shrink-0 items-center gap-[9px] px-4.5 text-[18px] font-bold tracking-[-0.055em] text-w-fg short:h-9.5">
        <img
          src="/chef.svg"
          width="27"
          height="27"
          alt={compact ? t('app.name') : ''}
          className="shrink-0 rounded-lg shadow-(--w-shadow-sm) group-hover:[transform:rotate(-9deg)]"
        />
        {!compact && t('app.name')}
        <button
          type="button"
          className="w-side-icon ml-auto"
          onClick={toggleSidebar}
          title={toggleLabel}
          aria-label={toggleLabel}
          aria-expanded={!compact}
        >
          {compact ? <Icons.ChevronRight size={15} aria-hidden="true" /> : <Icons.PanelLeftClose size={17} />}
        </button>
      </div>
      <div className="grid shrink-0 gap-[3px] px-2.5 short:gap-0">
        <WorkflowSearch
          workflows={workflows.data ?? NO_WORKFLOWS}
          tasks={tasks.data}
          pending={workflows.isPending || tasks.isPending}
          currentWorkflow={currentWorkflow}
          currentTask={currentTask}
        />
        <ChatsLink current={page === 'chats' || page === 'chat'} />
        <PageLink name="home" current={page === 'home'} />
      </div>
      <div className="mx-4.5 mt-2.5 mb-2 h-px shrink-0 bg-w-line short:my-1.5" />
      <WorkflowSection
        compact={compact}
        workflows={workflows}
        summary={summary}
        currentWorkflow={currentWorkflow}
        currentTask={currentTask}
      />
      <div className="mx-2.5 grid shrink-0 gap-0.5 border-t border-w-line pt-2 short:gap-0 short:pt-1">
        <PageLink name="settings" current={page === 'settings'} />
        <PageLink name="plugins" current={page === 'plugins' || page === 'plugin'} />
        <AgentUsageBar compact={compact} />
        <div className="w-side-statusbar mx-[5px] mt-1.5 flex items-center gap-1 border-t border-w-line pt-2 pl-1.5 short:mt-1 short:pt-1">
          <ConnectionIndicator />
          <UpdateIndicator />
          <QuickTheme />
        </div>
      </div>
    </nav>
  );
}

function QuickTheme() {
  const t = useT();
  const current = useTheme();
  const update = useUpdateConfig();
  return (
    <div
      className="relative ml-auto flex rounded-[9px] border border-w-line bg-(--w-switcher) p-0.5"
      role="group"
      aria-label={t('common.theme')}
    >
      {QUICK_THEMES.map(({ id, label, Icon }) => {
        const hint = t('theme.switch', { theme: t(label) });
        return (
          <button
            key={id}
            className="w-theme-option"
            type="button"
            aria-pressed={id === current.id}
            title={hint}
            aria-label={hint}
            disabled={update.isPending}
            onClick={() => {
              if (id !== current.id) update.mutate({ theme: id });
            }}
          >
            <Icon size={14} />
          </button>
        );
      })}
      {update.isError && (
        <Alert className="absolute right-0 bottom-[calc(100%+6px)] w-[175px] rounded-w bg-w-overlay p-2 shadow-(--w-shadow-menu)">
          {errorText(t, update.error)}
        </Alert>
      )}
    </div>
  );
}
