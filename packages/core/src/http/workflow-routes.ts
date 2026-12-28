import type { Context, Hono } from 'hono';
import { z } from 'zod';
import { LANGUAGES, type WorkflowApi, type TriggerApi, type SharingApi } from '../engine/types.js';
import { BadRequest } from './errors.js';
import { body, bodyWithFiles, originOf, text, uploadLimit, value } from './body.js';

const workflow = z.object({ definition: value });
const share = z.object({ description: text.optional() });
const attachment = z.strictObject({ filename: text });
const inspect = z.object({ share: value, language: z.enum(LANGUAGES).optional() });
const save = workflow.extend({ strict: z.boolean().optional() });
const create = save.extend({ id: text.optional() });
const history = z.object({ taskIds: z.array(text.min(1)).min(1) });
const instant = z.iso.datetime({ offset: true });
const pause = z.strictObject({ startAt: instant, endAt: instant.nullable() });
const preview = z.strictObject({ period: z.union([z.enum(['once', 'hour', 'today', 'hold']), pause]) });
const changePause = z.strictObject({ pause: pause.nullable(), firstAt: instant.optional() });
const task = z.object({ trigger: text, items: z.array(text).min(1).optional(), input: value.optional() });
const cliTask = z.object({ trigger: text.min(1).optional(), input: value.optional() });

function saveOptions(c: Context, strict?: boolean) {
  const origin = originOf(c);
  return strict ? ([{ ...origin[0], strict }] as const) : origin;
}

export function registerWorkflowRoutes(app: Hono, engine: WorkflowApi & TriggerApi & SharingApi) {
  app.get('/api/workflow-schema', (c) => c.json(engine.getWorkflowSchema()));
  app.get('/api/workflows', async (c) => c.json(await engine.listWorkflows()));
  app.post('/api/workflows', async (c) => {
    const { id, definition, strict } = await body(c, create);
    return c.json(await engine.createWorkflow(id, definition, ...saveOptions(c, strict)));
  });
  app.post('/api/workflows/validate', async (c) =>
    c.json(await engine.validateWorkflow((await body(c, workflow)).definition)),
  );
  app.post('/api/workflows/:id/share', async (c) => {
    const { description } = await body(c, share);
    return c.json(await engine.shareWorkflow(c.req.param('id'), description));
  });
  app.post('/api/workflows/inspect-attachment', async (c) => {
    const chat = originOf(c)[0]?.chat;
    if (!chat) throw new BadRequest('This operation needs an assistant conversation.');
    const { filename } = await body(c, attachment);
    return c.json(await engine.inspectAttachment(chat, filename));
  });
  app.post('/api/workflows/inspect', uploadLimit, async (c) => {
    const { share, language } = await body(c, inspect);
    return c.json(await engine.inspectWorkflow(share, language));
  });
  app.get('/api/workflows/:id', async (c) => c.json(await engine.getWorkflow(c.req.param('id'))));
  app.get('/api/workflows/:id/review', async (c) =>
    c.json(await engine.reviewWorkflow(c.req.param('id'), ...originOf(c))),
  );
  app.get('/api/workflows/:id/source', async (c) => c.json(await engine.getWorkflowSource(c.req.param('id'))));
  app.put('/api/workflows/:id', async (c) => {
    const { definition, strict } = await body(c, save);
    return c.json(await engine.updateWorkflow(c.req.param('id'), definition, ...saveOptions(c, strict)));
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
    const { input, trigger } = await body(c, cliTask);
    return c.json(await engine.triggerByCli(c.req.param('id'), input ?? null, trigger));
  });
  app.get('/api/workflows/:id/cron', async (c) => c.json(await engine.getCron(c.req.param('id'))));
  const cron = '/api/workflows/:id/triggers/:trigger/cron';
  app.post(`${cron}/preview`, async (c) => {
    const { period } = await body(c, preview);
    return c.json(await engine.previewCron(c.req.param('id'), c.req.param('trigger'), period));
  });
  app.put(`${cron}/pause`, async (c) =>
    c.json(await engine.setCronPause(c.req.param('id'), c.req.param('trigger'), await body(c, changePause))),
  );
  const list = '/api/workflows/:id/triggers/:trigger/list';
  app.get(list, async (c) => c.json(await engine.getList(c.req.param('id'), c.req.param('trigger'))));
  app.post(`${list}/refresh`, async (c) => c.json(await engine.refreshList(c.req.param('id'), c.req.param('trigger'))));
}
