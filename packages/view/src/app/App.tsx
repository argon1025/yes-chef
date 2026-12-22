import { QueryClientProvider, type QueryClient } from '@tanstack/react-query';
import { LucideProvider } from 'lucide-react';
import { useEffect } from 'react';
import { connectStream } from '../api/stream';
import { formatRoute, parseRoute } from '../router';
import { Preferences } from './Preferences';
import { useNotifications } from './notifications';
import { Shell } from './Shell';

function closeDeletedTask(ids: string[]) {
  const route = parseRoute(window.location.hash);
  if (route.name === 'task' && ids.includes(route.task)) {
    window.location.replace(formatRoute({ name: 'workflow-tasks', id: route.id, list: 'history' }));
  }
}

/** Root of the app. Connects to the workflow engine's stream and passes down query cache and language settings. */
export function App({ client }: { client: QueryClient }) {
  useEffect(() => connectStream(client, useNotifications.getState().push, closeDeletedTask), [client]);

  return (
    <QueryClientProvider client={client}>
      <Preferences>
        <LucideProvider size={16} strokeWidth={1.8}>
          <Shell />
        </LucideProvider>
      </Preferences>
    </QueryClientProvider>
  );
}
