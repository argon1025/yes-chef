import { RouteView } from './RouteView';
import { Sidebar } from './sidebar/Sidebar';
import { AgentUsageBar } from './AgentUsageBar';
import { NotificationCenter } from './NotificationCenter';
import './shell.css';

export function Shell() {
  return (
    <div className="w-app" onContextMenuCapture={(event) => event.preventDefault()}>
      <Sidebar />
      <div className="flex min-w-0 flex-1 flex-col">
        <main className="w-main relative">
          <RouteView />
        </main>
        <footer className="w-statusbar">
          <AgentUsageBar />
          <NotificationCenter />
        </footer>
      </div>
    </div>
  );
}
