import type { NodeDefinition, WorkflowDefinition } from '@yes-chef/core/api';
import { useState } from 'react';
import { NodeIcon } from '../../graph/NodeIcon';
import { useT } from '../../i18n';
import { useCatalog } from '../../plugins/catalog';
import { Link, type TaskList } from '../../router';
import type { WorkflowActivity } from './tasks';
import { TaskCounts } from './WorkflowTaskLinks';
import { IconButton, Icons } from '../../ui';
import { nodeName, START_BLOCK_ID, triggerLabel } from '../../workflow';
import { WorkflowIcon } from '../../workflow/WorkflowIcon';

interface Props {
  id: string;
  list: TaskList;
  node?: string;
  definition: WorkflowDefinition;
  activity: WorkflowActivity;
  nodes: ReadonlyMap<string, NodeDefinition>;
  onNavigate(): void;
}

export function WorkflowInfo({
  id,
  list,
  node,
  definition,
  nodes,
  activity: { open, finished, byNode },
  onNavigate,
}: Props) {
  const t = useT();
  const catalog = useCatalog();
  const [expanded, setExpanded] = useState(true);
  const name = definition.name.trim() || id;
  const triggers = definition.triggers.map((item) => triggerLabel(item, t, definition.triggers));
  return (
    <aside className="w-detail-side" aria-label={t('screen.detail.workflowInfo')}>
      <div className="w-detail-scroll">
        <div className="w-detail-summary w-scroll">
          <div className="flex items-center gap-2">
            <WorkflowIcon icon={definition.ui?.icon} size={34} />
            <Link to={{ name: 'workflow', id }} className="w-btn w-btn-quiet ml-auto">
              <Icons.Workflow size={15} />
              {t('screen.detail.viewFlow')}
            </Link>
            {triggers.length > 0 && (
              <IconButton
                label={t('screen.detail.workflowSummary')}
                aria-expanded={expanded}
                onClick={() => setExpanded(!expanded)}
              >
                {expanded ? <Icons.ChevronUp /> : <Icons.ChevronDown />}
              </IconButton>
            )}
          </div>
          <h2
            className="mt-3 line-clamp-2 text-[20px] leading-snug font-semibold tracking-tight wrap-anywhere"
            title={name}
          >
            {name}
          </h2>
          {expanded && triggers.length > 0 && (
            <dl>
              <dt>{t('trigger.on')}</dt>
              <dd>{triggers.join(' · ')}</dd>
            </dl>
          )}
        </div>
        <div className="w-scroll min-h-0 flex-1 overflow-y-auto">
          <nav className="wt-destinations" aria-label={name}>
            <Link
              to={{ name: 'workflow-tasks', id, list: 'tasks' }}
              aria-current={list === 'tasks' ? 'page' : undefined}
              onClick={onNavigate}
            >
              <Icons.Activity size={16} />
              {t('tasks.activeList')}
              <span className="wd-count ml-auto">{open.length}</span>
            </Link>
            <Link
              to={{ name: 'workflow-tasks', id, list: 'history' }}
              aria-current={list === 'history' ? 'page' : undefined}
              onClick={onNavigate}
            >
              <Icons.History size={16} />
              {t('tasks.historyList')}
              <span className="wd-count ml-auto">{finished.length}</span>
            </Link>
          </nav>
          {byNode.size > 0 && (
            <section className="wt-stages" aria-label={t('screen.detail.nodeActivity')}>
              <h3 className="flex items-center gap-2 px-2.5 py-3 text-w-base font-medium">
                {t('screen.detail.nodeActivity')}
              </h3>
              <ul>
                {[...byNode].map(([key, active]) => {
                  const item = nodes.get(key);
                  const start = key === START_BLOCK_ID;
                  const label = start ? t('start.title') : item ? nodeName(item) : active[0]?.current?.nodeName || key;
                  const current = key === node;
                  return (
                    <li key={key}>
                      <Link
                        className="wt-stage"
                        aria-current={current ? 'true' : undefined}
                        to={{ name: 'workflow-tasks', id, list: 'tasks', node: current ? undefined : key }}
                        onClick={onNavigate}
                      >
                        {start || item ? (
                          <NodeIcon start={start} node={item} plugins={catalog.plugins} size={22} />
                        ) : (
                          <Icons.Box size={18} />
                        )}
                        <span className="min-w-0 truncate" title={label}>
                          {label}
                        </span>
                        <TaskCounts tasks={active} />
                      </Link>
                    </li>
                  );
                })}
              </ul>
            </section>
          )}
        </div>
      </div>
    </aside>
  );
}
