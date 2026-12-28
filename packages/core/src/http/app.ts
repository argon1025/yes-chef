import { serveStatic } from '@hono/node-server/serve-static';
import { Hono } from 'hono';
import { CoreError, diagnostic, type ChatRestriction, type EngineApi } from '../engine/types.js';
import { registerConversationRoutes } from './conversation-routes.js';
import { body, object, originOf } from './body.js';
import { handleError, notFound } from './errors.js';
import { originGuard, type OriginGuardOptions } from './origin-guard.js';
import { registerPluginRoutes } from './plugin-routes.js';
import { registerStreamRoute } from './stream-route.js';
import { registerSystemRoutes } from './system-routes.js';
import { registerWorkflowRoutes } from './workflow-routes.js';

export interface AppDeps extends OriginGuardOptions {
  engine: EngineApi;
  viewDir?: string;
  /**
   * Once the workflow engine reads and prepares a task, this promise resolves. If present, the API request waits
   * until then. This is because a port is opened first, then the second app is filtered out, and finally the
   * workflow engine is started.
   */
  ready?: Promise<void>;
}

function checkChatWrite(access: ChatRestriction | undefined, method: string, path: string) {
  if (!access || method === 'GET') return;
  // PUT and DELETE on the same path target a workflow whose ID is "validate".
  if (method === 'POST' && path === '/api/workflows/validate') return;
  if (access === 'review') {
    throw new CoreError(
      'FORBIDDEN',
      diagnostic(
        'WORKFLOW_REVIEW_ONLY',
        'This review is read-only. Ask for approval before making changes in a later turn.',
      ),
    );
  }
  if (method === 'POST') {
    if (path === '/api/workflows/inspect-attachment') return;
    if (path === '/api/profiles' && access !== 'inspect') return;
    if (path === '/api/workflows' && access === 'create-workflow') return;
  }
  throw new CoreError(
    'FORBIDDEN',
    diagnostic(
      'WORKFLOW_IMPORT_RESTRICTED',
      'During import, resolve dependencies before creating a new workflow. Existing items and task execution are off limits.',
    ),
  );
}

export function createApp(deps: AppDeps): Hono {
  const { engine } = deps;
  const app = new Hono();

  app.onError(handleError);
  app.notFound(notFound);
  app.use('*', originGuard({ port: deps.port, dev: deps.dev }));
  if (deps.ready) {
    const { ready } = deps;
    app.use('/api/*', async (_c, next) => {
      await ready;
      await next();
    });
  }

  app.use('/api/*', async (c, next) => {
    const chat = originOf(c)[0]?.chat;
    if (chat) checkChatWrite(engine.chatRestriction(chat), c.req.method, c.req.path);
    await next();
  });
  registerSystemRoutes(app, engine.system, deps.port);
  app.get('/api/config', (c) => c.json(engine.getConfig()));
  app.put('/api/config', async (c) => c.json(await engine.updateConfig(await body(c, object))));
  app.get('/api/agents', async (c) => c.json(await engine.listAgents()));
  app.get('/api/agents/:id/usage', async (c) => c.json(await engine.getAgentUsage(c.req.param('id'))));
  registerPluginRoutes(app, engine);
  registerWorkflowRoutes(app, engine);
  registerConversationRoutes(app, engine);
  registerStreamRoute(app, engine);

  // Here, it ends to prevent the absence of an API path from being redirected to the screen file (index.html).
  app.all('/api/*', notFound);

  if (deps.viewDir) serveView(app, deps.viewDir);

  return app;
}

function serveView(app: Hono, root: string) {
  app.use('*', async (c, next) => {
    // After updating the app, it ensures that the old index.html cached in the browser is not loaded, preventing
    // the app from attempting to load a missing file.
    c.header('Cache-Control', 'no-cache');
    await next();
  });
  app.use('*', serveStatic({ root }));
  app.get('*', serveStatic({ root, path: 'index.html' }));
}
