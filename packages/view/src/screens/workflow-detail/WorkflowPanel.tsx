import type { WorkflowDefinition } from '@yes-chef/core/api';
import { useId, useState, useLayoutEffect, useRef, type ReactNode } from 'react';
import { useT } from '../../i18n';
import { Link, navigate, type TaskList } from '../../router';
import { Icons, useEscape } from '../../ui';
import { WorkflowIcon } from '../../workflow/WorkflowIcon';
import { ShareWorkflow } from './ShareWorkflow';
import { useImprovement } from './useImprovement';
import type { WorkflowActivity } from './tasks';

interface Props {
  id: string;
  definition?: WorkflowDefinition;
  triggerControl: ReactNode;
  onInset(inset: { left: number; right: number; top: number; bottom: number }): void;
  list?: TaskList;
  node?: string;
  task?: string;
  activity?: WorkflowActivity;
  onCloseTask(): void;
  children: ReactNode;
}

export function WorkflowPanel({
  id,
  definition,
  triggerControl,
  onInset,
  list,
  node,
  task,
  activity,
  onCloseTask,
  children,
}: Props) {
  const t = useT();
  const panelId = useId();
  const improvement = useImprovement(id, activity?.improvementAt);
  // Mount the list on first use, then keep its search and scroll position across toggles.
  const [panel, setPanel] = useState({ list, node, task, expanded: list ? true : undefined });
  const open = !!task || !!panel.expanded;
  const header = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    const element = header.current;
    if (!element || typeof ResizeObserver === 'undefined') return;
    const measure = () => {
      const { width, height } = element.getBoundingClientRect();
      if (!width || !height) return;
      onInset(
        open
          ? { left: Math.ceil(width) + 32, right: 24, top: 32, bottom: 32 }
          : { left: 36, right: 36, top: Math.ceil(height) + 32, bottom: 32 },
      );
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [open, onInset]);
  const changedList = list !== panel.list || node !== panel.node;
  if (changedList || task !== panel.task) {
    setPanel({ list, node, task, expanded: changedList || task ? !!list : panel.expanded });
  }
  function togglePanel() {
    setPanel({ ...panel, expanded: !open });
    if (task) onCloseTask();
  }

  useEscape(
    ({ target }) => {
      if (target instanceof Element && target.closest('nav') && !target.closest('.wd-layout')) return false;
      if (task) onCloseTask();
      else if (node) navigate({ name: 'workflow-tasks', id, list: 'tasks' });
      else if (list) navigate({ name: 'workflow', id });
      else if (open) togglePanel();
    },
    { enabled: open || !!list },
  );
  const label = t('screen.detail.taskList');
  const name = definition ? definition.name.trim() || t('screen.detail.unnamed') : id;
  const meta =
    definition &&
    [
      name !== id && id,
      t('screen.detail.nodeCount', { count: definition.nodes.length }),
      t('screen.detail.triggerCount', { count: definition.triggers.length }),
    ]
      .filter(Boolean)
      .join(' · ');
  const title = (
    <>
      <span className="truncate">{name}</span>{' '}
      {meta && (
        <span aria-hidden="true" className="wd-meta" title={meta}>
          {meta}
        </span>
      )}
    </>
  );
  return (
    <div className="wd-panel">
      <header ref={header} className="wd-header">
        <div className="wd-identity">
          <WorkflowIcon icon={definition?.ui.icon} size={32} />
          {task ? (
            <Link to={{ name: 'workflow', id }} title={name} className="wd-title w-focus hover:underline">
              {title}
            </Link>
          ) : (
            <h1 title={name} className="wd-title">
              {title}
            </h1>
          )}
          {definition && <ShareWorkflow id={id} definition={definition} />}
          {definition && improvement.toggle}
        </div>
        {definition && improvement.notice}
        {definition && (
          <div className="wd-actions">
            {triggerControl}
            <Link to={{ name: 'workflow-edit', id }} className="w-btn">
              <Icons.Pencil size={14} aria-hidden="true" />
              {t('action.edit')}
            </Link>
          </div>
        )}
        <button
          type="button"
          className="wd-toggle w-focus"
          aria-controls={panelId}
          aria-label={label}
          title={t(open ? 'screen.detail.collapseTasks' : 'screen.detail.expandTasks')}
          aria-expanded={open}
          onClick={togglePanel}
        >
          <Icons.ChevronDown size={19} aria-hidden="true" />
        </button>
      </header>
      <aside id={panelId} className="wd-side" aria-label={label} hidden={!open} inert={!open}>
        {panel.expanded !== undefined && (
          <>
            <nav className="wt-destinations" aria-label={name}>
              {(['tasks', 'history'] as const).map((tab) => {
                const caption = t(tab === 'tasks' ? 'tasks.activeList' : 'tasks.historyList');
                return (
                  <Link
                    key={tab}
                    to={{ name: 'workflow-tasks', id, list: tab }}
                    aria-current={(list ?? 'tasks') === tab ? 'page' : undefined}
                    aria-label={caption}
                  >
                    {caption}
                    {activity && (
                      <span className="wd-count">{(tab === 'tasks' ? activity.open : activity.finished).length}</span>
                    )}
                  </Link>
                );
              })}
            </nav>
            {children}
          </>
        )}
      </aside>
    </div>
  );
}
