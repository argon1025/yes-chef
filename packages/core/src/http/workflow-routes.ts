import type { Hono } from 'hono';
import { z } from 'zod';
import type { WorkflowApi, TriggerApi } from '../engine/types.js';
import { body, bodyWithFiles, originOf, text, uploadLimit, value, object } from './body.js';

const workflow = z.object({ definition: value });
const create = workflow.extend({ id: text.optional() });
const history = z.object({ taskIds: z.array(text.min(1)).min(1) });
const task = z.object({ trigger: text, items: z.array(text).min(1).optional(), input: value.optional() });

export function registerWorkflowRoutes(app: Hono, engine: WorkflowApi & TriggerApi) {
  app.get('/api/workflow-schema', (c) => c.json(engine.getWorkflowSchema()));
  app.get('/api/workflows', async (c) => c.json(await engine.listWorkflows()));
  app.post('/api/workflows', async (c) => {
    const { id, definition } = await body(c, create);
    return c.json(await engine.createWorkflow(id, definition, ...originOf(c)));
  });
  app.post('/api/workflows/validate', async (c) =>
    c.json(await engine.validateWorkflow((await body(c, workflow)).definition)),
  );
  app.get('/api/workflows/:id', async (c) => c.json(await engine.getWorkflow(c.req.param('id'))));
  app.put('/api/workflows/:id', async (c) => {
    const { definition } = await body(c, workflow);
    return c.json(await engine.updateWorkflow(c.req.param('id'), definition, ...originOf(c)));
  });
  app.delete('/api/workflows/:id', async (c) => {
    await engine.deleteWorkflow(c.req.param('id'));
    return c.body(null, 204);
  });
  app.post('/api/workflows/:id/history/delete', async (c) => {
    const { taskIds } = await body(c, history);
    await engine.deleteTaskHistory(c.req.param('id'), taskIds);
    return c.body(null, 204);
  });
  app.post('/api/workflows/:id/tasks', uploadLimit, async (c) => {
    const { data, uploads } = await bodyWithFiles(c, task);
    return c.json(await engine.createTask(c.req.param('id'), data, ...uploads));
  });
  app.post('/api/workflows/:id/trigger', async (c) => {
    const { input } = await body(c, object);
    return c.json(await engine.triggerByCli(c.req.param('id'), input ?? null));
  });
  const list = '/api/workflows/:id/triggers/:trigger/list';
  app.get(list, async (c) => c.json(await engine.getList(c.req.param('id'), c.req.param('trigger'))));
  app.post(`${list}/refresh`, async (c) => c.json(await engine.refreshList(c.req.param('id'), c.req.param('trigger'))));
}
