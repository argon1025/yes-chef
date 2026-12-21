import type { TaskRecord, TaskStatus } from '@yes-chef/core/api';

/**
 * Use hash routes so navigation works the same way in Electron and browsers.
 *
 * - `#/` shows the dashboard, or creation options before the first workflow.
 * - `#/new` opens the workflow editor outside `workflows/` to avoid workflow ID collisions.
 * - `#/workflows/:id` shows the graph.
 * - `#/workflows/:id/tasks` and `#/workflows/:id/history` show the task lists.
 * - Append the task ID to its list path to open the details.
 * - `#/workflows/:id/edit` edits an existing workflow.
 * - `#/plugins` lists plugins. `#/plugins/:id` shows nodes, triggers and profiles.
 * - `#/settings` opens settings.
 * - `#/chats` starts a chat when the first message is sent. `#/chats/:id` opens an existing chat.
 */
export type TaskList = 'tasks' | 'history';

export type Route =
  | { name: 'home' }
  | { name: 'workflow-new' }
  | { name: 'workflow'; id: string }
  | { name: 'workflow-tasks'; id: string; list: TaskList; node?: string }
  | { name: 'task'; id: string; list: TaskList; task: string }
  | { name: 'workflow-edit'; id: string }
  | { name: 'plugins' }
  | { name: 'plugin'; id: string }
  | { name: 'settings'; section?: 'plugins' }
  | { name: 'chats' }
  | { name: 'chat'; id: string };

/** Notifications can point at an active task before its record is loaded. */
export function taskRoute({
  workflow,
  id,
  status,
}: Pick<TaskRecord, 'workflow' | 'id'> & { status?: TaskStatus }): Route {
  return { name: 'task', id: workflow, list: status === 'finished' ? 'history' : 'tasks', task: id };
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
      if (fourth) return { name: 'task', id: second, list: third, task: fourth };
      const node = third === 'tasks' && query.get('node');
      return { name: 'workflow-tasks', id: second, list: third, ...(node && { node }) };
    }
    return FALLBACK;
  }
  if (segments.length > 2) return FALLBACK;
  if (first === 'settings' && second === undefined)
    return query.get('section') === 'plugins' ? { name: 'settings', section: 'plugins' } : { name: 'settings' };
  if (first === 'new' && second === undefined) return { name: 'workflow-new' };
  if (first === 'plugins') {
    if (second === undefined) return { name: 'plugins' };
    return { name: 'plugin', id: second };
  }
  if (first === 'chats') {
    if (second === undefined) return { name: 'chats' };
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
      const base = `#/workflows/${encodeURIComponent(route.id)}/${route.list}`;
      if (route.name === 'task') return `${base}/${encodeURIComponent(route.task)}`;
      return route.list === 'tasks' && route.node ? `${base}?node=${encodeURIComponent(route.node)}` : base;
    }
    case 'workflow-edit':
      return `#/workflows/${encodeURIComponent(route.id)}/edit`;
    case 'plugins':
      return '#/plugins';
    case 'plugin':
      return `#/plugins/${encodeURIComponent(route.id)}`;
    case 'settings':
      return route.section === 'plugins' ? '#/settings?section=plugins' : '#/settings';
    case 'chats':
      return '#/chats';
    case 'chat':
      return `#/chats/${encodeURIComponent(route.id)}`;
  }
}
