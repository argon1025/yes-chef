import type { Hono } from 'hono';
import type { Health } from '../api-types.js';
import type { EngineApi } from '../engine/types.js';

/** Functionality unrelated to workflow execution, specific to the app itself. */
export function registerSystemRoutes(app: Hono, system: EngineApi['system'], port: number | (() => number)) {
  app.get('/api/health', (c) => {
    const health: Health = {
      ok: true,
      name: 'yes-chef',
      version: system.version,
      port: typeof port === 'number' ? port : port(),
    };
    return c.json(health);
  });

  app.get('/api/update', async (c) => c.json(await system.update()));
  app.get('/api/cli-link', async (c) => c.json(await system.cliLink()));
  app.post('/api/cli-link', async (c) => c.json(await system.linkCli()));
  app.get('/api/a2ui/catalog', (c) => c.json(system.a2uiCatalog()));
}
