import type { TaskRecord, WorkflowSummary } from '@yes-chef/core/api';
import { useMemo, useState } from 'react';
import { useTasks, useWorkflows } from '../../api';
import { useT } from '../../i18n';
import { Icons, QueryStatus, Screen } from '../../ui';
import { dashboardActivity } from './activity';
import { ActiveTasks, Requests } from './OpenTasks';
import { Overview, Recent } from './Results';
import { Welcome } from './Welcome';
import './dashboard.css';

function Dashboard({ workflows, tasks }: { workflows: WorkflowSummary[]; tasks: TaskRecord[] }) {
  const [selected, select] = useState('');
  const { requests, active, history, groups, options } = useMemo(
    () => dashboardActivity(workflows, tasks),
    [workflows, tasks],
  );
  const scoped = options.length > 1 ? options.find((group) => group.workflow.id === selected) : undefined;
  if (selected && !scoped) select('');
  const scope = { focus: scoped?.workflow, options, select };
  return (
    <div className="db-layout">
      <div className="db-column">
        <Recent entries={scoped?.results ?? history} {...scope} />
        <Overview groups={groups} {...scope} />
      </div>
      <div className="db-column">
        <Requests entries={requests} />
        <ActiveTasks entries={active} />
      </div>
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
    <div className="db-scroll">
      <Dashboard tasks={tasks.data} workflows={workflows.data} />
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
