import type { TaskRecord, TaskStatus } from '@yes-chef/core/api';

/**
 * Use hash routes so navigation works the same way in Electron and browsers.
 *
 * - `#/` shows the dashboard, or creation options before the first workflow.
 * - `#/new` opens the workflow editor outside `workflows/` to avoid workflow ID collisions.
 * - `#/workflows/:id` shows the graph.
 * - `#/workflows/:id/tasks` and `#/workflows/:id/history` select a list and leave the graph visible.
 * - Append a task ID to show its details, retaining an optional node filter on active tasks.
 * - `#/workflows/:id/edit` edits an existing workflow.
 * - `#/plugins` lists installed plugins. `#/plugins/:id` shows nodes, triggers and profiles.
 * - `#/plugins?store=` browses all stores, with optional store ID, plugin tags and search text.
 * - `#/settings` opens settings.
 * - `#/chats` starts a chat when the first message is sent. `#/chats/:id` opens an existing chat.
 * - `#/chats?repair=:id`, `?recover=:id` or `?improve=:id` starts an editable, unsent draft for one workflow.
 */
export type TaskList = 'tasks' | 'history';
export type SettingsSection = 'plugins' | 'version';
const draftModes = ['repair', 'recover', 'improve'] as const;
export type WorkflowDraft = { mode: (typeof draftModes)[number]; workflow: string };

export type PluginStoreFilter = { market?: string; ids: string[]; search?: string };

export type Route =
  | { name: 'home' }
  | { name: 'workflow-new' }
  | { name: 'workflow'; id: string }
  | { name: 'workflow-tasks'; id: string; list: TaskList; node?: string }
  | { name: 'task'; id: string; list: TaskList; task: string; node?: string }
  | { name: 'workflow-edit'; id: string }
  | { name: 'plugins'; store?: PluginStoreFilter }
  | { name: 'plugin'; id: string }
  | { name: 'settings'; section?: SettingsSection }
  | { name: 'chats'; draft?: WorkflowDraft }
  | { name: 'chat'; id: string };

/** Notifications can point at an active task before its record is loaded. */
export function taskRoute(
  { workflow, id, status }: Pick<TaskRecord, 'workflow' | 'id'> & { status?: TaskStatus },
  node?: string,
): Route {
  return {
    name: 'task',
    id: workflow,
    list: status === 'finished' ? 'history' : 'tasks',
    task: id,
    ...(node && { node }),
  };
}

const FALLBACK: Route = { name: 'home' };

/** Parse the hash and fall back to the dashboard for unknown routes. */
export function parseRoute(hash: string): Route {
  const raw = hash.startsWith('#') ? hash.slice(1) : hash;
  if (raw === '') return FALLBACK;
  if (!raw.startsWith('/')) return FALLBACK;

  const queryAt = raw.indexOf('?');
  const path = queryAt === -1 ? raw : raw.slice(0, queryAt);
  const query = new URLSearchParams(queryAt === -1 ? '' : raw.slice(queryAt));

  let segments: string[];
  try {
    segments = path.split('/').filter(Boolean).map(decodeURIComponent);
  } catch {
    // Malformed or incorrectly encoded address
    return FALLBACK;
  }

  const [first, second, third, fourth] = segments;
  if (first === 'workflows' && second !== undefined && segments.length <= 4) {
    if (!third) return { name: 'workflow', id: second };
    if (third === 'edit' && !fourth) return { name: 'workflow-edit', id: second };
    if (third === 'tasks' || third === 'history') {
      const node = third === 'tasks' && query.get('node');
      if (fourth) return { name: 'task', id: second, list: third, task: fourth, ...(node && { node }) };
      return { name: 'workflow-tasks', id: second, list: third, ...(node && { node }) };
    }
    return FALLBACK;
  }
  if (segments.length > 2) return FALLBACK;
  if (first === 'settings' && second === undefined) {
    const section = query.get('section');
    return section === 'plugins' || section === 'version' ? { name: 'settings', section } : { name: 'settings' };
  }
  if (first === 'new' && second === undefined) return { name: 'workflow-new' };
  if (first === 'plugins') {
    if (second === undefined) {
      if (!query.has('store')) return { name: 'plugins' };
      const market = query.get('store') || undefined;
      const ids = [...new Set(query.getAll('plugin').filter(Boolean))];
      const search = query.get('q');
      return { name: 'plugins', store: { market, ids, ...(search && { search }) } };
    }
    return { name: 'plugin', id: second };
  }
  if (first === 'chats') {
    if (second === undefined) {
      for (const mode of draftModes) {
        const workflow = query.get(mode);
        if (workflow) return { name: 'chats', draft: { mode, workflow } };
      }
      return { name: 'chats' };
    }
    return { name: 'chat', id: second };
  }
  return FALLBACK;
}

/** Convert a screen address into a hash. This is the inverse of the `parseRoute` function. */
export function formatRoute(route: Route): string {
  switch (route.name) {
    case 'home':
      return '#/';
    case 'workflow-new':
      return '#/new';
    case 'workflow':
      return `#/workflows/${encodeURIComponent(route.id)}`;
    case 'workflow-tasks':
    case 'task': {
      const selected = route.name === 'task' ? '/' + encodeURIComponent(route.task) : '';
      const base = `#/workflows/${encodeURIComponent(route.id)}/${route.list}${selected}`;
      return route.list === 'tasks' && route.node ? `${base}?node=${encodeURIComponent(route.node)}` : base;
    }
    case 'workflow-edit':
      return `#/workflows/${encodeURIComponent(route.id)}/edit`;
    case 'plugins': {
      if (!route.store) return '#/plugins';
      const query = new URLSearchParams({ store: route.store.market ?? '' });
      for (const id of route.store.ids) query.append('plugin', id);
      if (route.store.search) query.set('q', route.store.search);
      return '#/plugins?' + query;
    }
    case 'plugin':
      return `#/plugins/${encodeURIComponent(route.id)}`;
    case 'settings':
      return route.section ? `#/settings?section=${route.section}` : '#/settings';
    case 'chats':
      return route.draft ? `#/chats?${route.draft.mode}=${encodeURIComponent(route.draft.workflow)}` : '#/chats';
    case 'chat':
      return `#/chats/${encodeURIComponent(route.id)}`;
  }
}
