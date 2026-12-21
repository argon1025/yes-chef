import { RouteView } from './RouteView';
import { Sidebar } from './sidebar/Sidebar';
import { Toasts } from './Toasts';
import './shell.css';

export function Shell() {
  return (
    <div className="w-app" onContextMenuCapture={(event) => event.preventDefault()}>
      <Sidebar />
      <main className="w-main relative">
        <RouteView />
      </main>
      <Toasts />
    </div>
  );
}
