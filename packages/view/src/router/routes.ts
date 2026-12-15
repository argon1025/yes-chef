/**
 * Use hash routes so navigation works the same way in Electron and browsers.
 *
 * - `#/` shows the dashboard. Add `?task=<id>` to open a task conversation.
 * - `#/new` opens the workflow editor outside `workflows/` to avoid workflow ID collisions.
 * - `#/workflows/:id` shows a workflow and also accepts `?task=<id>`.
 * - `#/workflows/:id/edit` edits an existing workflow.
 * - `#/plugins` lists plugins. `#/plugins/:id` shows nodes, triggers and profiles.
 * - `#/settings` opens settings.
 * - `#/chats` starts a chat when the first message is sent. `#/chats/:id` opens an existing chat.
 */
export type Route =
  | { name: 'home'; task?: string }
  | { name: 'workflow-new' }
  | { name: 'workflow'; id: string; task?: string }
  | { name: 'workflow-edit'; id: string }
  | { name: 'plugins' }
  | { name: 'plugin'; id: string }
  | { name: 'settings'; section?: 'plugins' }
  | { name: 'chats' }
  | { name: 'chat'; id: string };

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

  const [first, second, third, ...rest] = segments;
  if (rest.length > 0) return FALLBACK;
  const task = query.get('task');
  if (first === undefined) return task ? { name: 'home', task } : FALLBACK;
  if (first === 'settings' && second === undefined)
    return query.get('section') === 'plugins' ? { name: 'settings', section: 'plugins' } : { name: 'settings' };
  if (first === 'new' && second === undefined) return { name: 'workflow-new' };
  if (first === 'plugins') {
    if (second === undefined) return { name: 'plugins' };
    return third === undefined ? { name: 'plugin', id: second } : FALLBACK;
  }
  if (first === 'chats') {
    if (second === undefined) return { name: 'chats' };
    return third === undefined ? { name: 'chat', id: second } : FALLBACK;
  }
  if (first !== 'workflows' || second === undefined) return FALLBACK;

  if (third === 'edit') return { name: 'workflow-edit', id: second };
  if (third !== undefined) return FALLBACK;

  return task ? { name: 'workflow', id: second, task } : { name: 'workflow', id: second };
}

/** Convert a screen address into a hash. This is the inverse of the `parseRoute` function. */
export function formatRoute(route: Route): string {
  switch (route.name) {
    case 'home':
      return route.task ? `#/?task=${encodeURIComponent(route.task)}` : '#/';
    case 'workflow-new':
      return '#/new';
    case 'workflow': {
      const base = `#/workflows/${encodeURIComponent(route.id)}`;
      return route.task ? `${base}?task=${encodeURIComponent(route.task)}` : base;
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
