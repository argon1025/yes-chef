import { isObject } from '../../json.js';
import { AgentUnavailableError, type Option } from '../adapter.js';
import type { Env } from '../env.js';
import { CodexServer } from './server.js';

export function createModelList(env: Env) {
  let loading: Promise<Option[]> | undefined;
  return () =>
    (loading ??= listModels(env).finally(() => {
      loading = undefined;
    }));
}

async function listModels(env: Env): Promise<Option[]> {
  const server = new CodexServer(env);
  try {
    await server.initialize();
    // A list is sent even before login. External providers can use without an OpenAI account.
    const auth = await server.call('account/read', { refreshToken: false });
    if (typeof auth.requiresOpenaiAuth !== 'boolean' || !('account' in auth))
      throw new Error('Could not check the Codex account status.');
    if (auth.requiresOpenaiAuth && !auth.account)
      throw new AgentUnavailableError('Sign in to Codex.', 'login-required');

    const models = new Map<string, Option>();
    const seen = new Set<string>();
    let cursor: string | undefined;
    do {
      const page = await server.call('model/list', { includeHidden: false, cursor });
      if (!Array.isArray(page.data)) throw new Error('Could not load the Codex model list.');
      for (const entry of page.data) {
        if (!isObject(entry) || entry.hidden) continue;
        // Stores the model name received by thread/start. Does not replace with list item ID or isDefault.
        const id = entry.model;
        if (typeof id !== 'string' || !id.trim() || id === 'default') continue;
        const label = typeof entry.displayName === 'string' && entry.displayName.trim() ? entry.displayName : id;
        models.set(id, { id, label });
      }
      cursor = typeof page.nextCursor === 'string' ? page.nextCursor : undefined;
      if (cursor && seen.has(cursor)) throw new Error('Codex returned a repeated page of models.');
      if (cursor) seen.add(cursor);
    } while (cursor);
    return [...models.values()];
  } finally {
    server.close();
  }
}
