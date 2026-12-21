import type { TaskRecord, WorkflowSummary } from '@yes-chef/core/api';
import { useMemo, useState } from 'react';
import { useTasks, useWorkflows } from '../../api';
import { useT } from '../../i18n';
import { Link } from '../../router';
import { Icons, QueryStatus, Screen } from '../../ui';
import { workflowTitle } from '../../workflow';
import { WorkflowIcon } from '../../workflow/WorkflowIcon';
import { dashboardActivity, pageSize } from './activity';
import { ActiveTasks, Requests } from './OpenTasks';
import { Page } from './parts';
import { Overview, Recent } from './Results';
import { Welcome } from './Welcome';
import './dashboard.css';

function FirstTask({ workflows }: { workflows: WorkflowSummary[] }) {
  const t = useT();
  return (
    <section className="db-start">
      <h2>{t('screen.dashboard.firstTask')}</h2>
      <p>{t('screen.dashboard.firstTaskBody')}</p>
      <Page name={t('nav.workflows')} items={workflows} size={pageSize.workflows}>
        {(rows) => (
          <div className="db-links">
            {rows.map((w) => (
              <Link key={w.id} to={{ name: 'workflow', id: w.id }} title={workflowTitle(w)}>
                <WorkflowIcon size={26} icon={w.icon} />
                <span className="min-w-0 flex-1 truncate">{workflowTitle(w)}</span>
                <Icons.ArrowUpRight size={16} className="shrink-0 text-w-fg-3" />
              </Link>
            ))}
          </div>
        )}
      </Page>
    </section>
  );
}

function Dashboard({ workflows, tasks }: { workflows: WorkflowSummary[]; tasks: TaskRecord[] }) {
  const t = useT();
  const [selected, select] = useState('');
  const { requests, active, history, groups, options } = useMemo(
    () => dashboardActivity(workflows, tasks),
    [workflows, tasks],
  );
  const scoped = options.length > 1 ? options.find((group) => group.workflow.id === selected) : undefined;
  if (selected && !scoped) select('');
  const scope = { focus: scoped?.workflow.id ?? '', options, select };
  return (
    <div className="db-layout">
      <div className="db-column">
        {requests.length ? (
          <Requests entries={requests} />
        ) : (
          <div className="db-clear">
            <Icons.CircleCheck size={16} />
            {t(active.length ? 'screen.dashboard.clearInbox' : 'tasks.noneActive')}
          </div>
        )}
        {active.length > 0 && <ActiveTasks entries={active} />}
        <Overview groups={groups} {...scope} />
      </div>
      {history.length > 0 && <Recent key={scope.focus} entries={scoped?.results ?? history} {...scope} />}
    </div>
  );
}

function DashboardContent() {
  const workflows = useWorkflows();
  const tasks = useTasks();
  if (!workflows.data) return <QueryStatus query={workflows} />;
  if (!workflows.data.length) return <Welcome />;
  if (!tasks.data) return <QueryStatus query={tasks} />;
  return (
    <div className="db-scroll w-scroll">
      {tasks.data.length ? (
        <Dashboard tasks={tasks.data} workflows={workflows.data} />
      ) : (
        <FirstTask workflows={workflows.data} />
      )}
    </div>
  );
}

export function DashboardScreen() {
  const t = useT();
  return (
    <Screen leading={<Icons.LayoutDashboard className="shrink-0 text-w-fg-3" size={17} />} title={t('nav.home')}>
      <DashboardContent />
    </Screen>
  );
}
