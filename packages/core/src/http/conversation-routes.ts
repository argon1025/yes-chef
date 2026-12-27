import { compositionBody, reviewBody } from './input.js';
import type { Context, Hono } from 'hono';
import { z } from 'zod';
import type { HumanAction, TaskStatus } from '../api-types.js';
import type { ConversationApi } from '../engine/types.js';
import { defined } from '../json.js';
import { body, bodyWithFiles, flag, text, uploadLimit } from './body.js';
import { registerFileRoutes } from './file-routes.js';
import { BadRequest } from './errors.js';

const status = z
  .enum(['queued', 'running', 'action-required', 'stopped', 'finished'] satisfies TaskStatus[])
  .optional();
const actions = ['rerun', 'resume'] as const satisfies readonly HumanAction[];
const note = z.strictObject({ memo: text.optional() });
const message = z.strictObject({ run: text, text });
const chatMessage = z.strictObject({
  text,
  effort: text.optional(),
  permission: text.optional(),
  workflows: z.array(z.string('must be an array of strings.'), 'must be an array of strings.').optional(),
});
const chat = chatMessage.extend({ agent: text, model: text });
const followUp = chatMessage.extend({ replyTo: z.number().int().positive().optional() });
const answer = z
  .strictObject({ id: text, allow: flag.optional(), answers: z.array(z.array(text).min(1)).min(1).optional() })
  .refine(({ allow, answers }) => (allow === undefined) !== (answers === undefined), {
    path: ['allow'],
    message: 'cannot be sent with answers. Provide exactly one of the two.',
  });
const done = z.object({ result: text });

function after(c: Context) {
  const value = c.req.query('after');
  if (value === undefined) return;
  if (!/^\d+$/.test(value)) throw new BadRequest('after must be a nonnegative integer.');
  return Number(value);
}

export function registerConversationRoutes(app: Hono, engine: ConversationApi) {
  registerFileRoutes(app, engine);
  app.get('/api/tasks', (c) => {
    const raw = c.req.query('status');
    const parsed = status.safeParse(raw);
    if (!parsed.success) throw new BadRequest(`Unknown task status: ${raw}`);
    return c.json(engine.listTasks(defined({ workflow: c.req.query('workflow'), status: parsed.data })));
  });
  app.get('/api/tasks/:id', (c) => c.json(engine.getTask(c.req.param('id'))));
  app.get('/api/tasks/:id/events', async (c) => {
    const cursor = after(c);
    const limit = c.req.query('limit');
    if (limit !== undefined && !/^[1-9]\d*$/.test(limit)) throw new BadRequest('limit must be a positive integer.');
    return c.json(await engine.getTaskEvents(c.req.param('id'), cursor, ...(limit ? [Number(limit)] : [])));
  });
  app.post('/api/tasks/:id/message', uploadLimit, async (c) => {
    const { data, uploads } = await bodyWithFiles(c, message);
    return c.json(await engine.sendMessage(c.req.param('id'), data.run, data.text, ...uploads));
  });
  app.post('/api/tasks/:id/proceed', async (c) =>
    c.json(await engine.proceed(c.req.param('id'), (await body(c, z.strictObject({ run: text }))).run)),
  );
  app.post('/api/tasks/:id/compose', async (c) => {
    const { run, draft } = await body(c, compositionBody);
    return c.json(await engine.submitComposition(c.req.param('id'), run, draft));
  });
  app.post('/api/tasks/:id/review', async (c) => {
    const { run, ...decision } = await body(c, reviewBody);
    return c.json(await engine.submitReview(c.req.param('id'), run, decision));
  });
  for (const action of ['interrupt', 'close'] as const) {
    app.post(`/api/tasks/:id/${action}`, async (c) => {
      const id = c.req.param('id');
      // Node can expose an empty POST as a stream. Hono caches the text for subsequent JSON parsing.
      if (!(await c.req.text())) return c.json(await engine[action](id));
      const { memo } = await body(c, note);
      return c.json(await engine[action](id, memo));
    });
  }
  for (const action of actions) {
    app.post(`/api/tasks/:id/${action}`, async (c) => c.json(await engine[action](c.req.param('id'))));
  }

  app.get('/api/chats', (c) => c.json(engine.listChats()));
  app.post('/api/chats', uploadLimit, async (c) => {
    const { data, uploads } = await bodyWithFiles(c, chat);
    return c.json(await engine.createChat(data, ...uploads));
  });
  app.get('/api/chats/:id', (c) => c.json(engine.getChat(c.req.param('id'))));
  app.get('/api/chats/:id/events', async (c) => c.json(await engine.getChatEvents(c.req.param('id'), after(c))));
  app.post('/api/chats/:id/permission', async (c) => {
    const { permission } = await body(c, z.strictObject({ permission: text }));
    return c.json(await engine.setChatPermission(c.req.param('id'), permission));
  });
  app.post('/api/chats/:id/message', uploadLimit, async (c) => {
    const { data, uploads } = await bodyWithFiles(c, followUp);
    return c.json(await engine.sendChatMessage(c.req.param('id'), data, ...uploads));
  });
  app.post('/api/chats/:id/interrupt', async (c) => c.json(await engine.interruptChat(c.req.param('id'))));
  app.delete('/api/chats/:id', async (c) => {
    await engine.deleteChat(c.req.param('id'));
    return c.body(null, 204);
  });
  for (const [route, method] of [
    ['tasks', 'answerApproval'],
    ['chats', 'answerChatApproval'],
  ] as const) {
    app.post(`/api/${route}/:id/approval`, async (c) => {
      const reply = await body(c, answer);
      return c.json(await engine[method](c.req.param('id'), reply.id, reply.answers ?? reply.allow!));
    });
  }

  app.get('/api/runs/:run/task', (c) => c.json(engine.getTaskByRunId(c.req.param('run'))));
  app.get('/api/runs/:run/context', async (c) => {
    const view = c.req.query('view') ?? 'summary';
    if (view !== 'summary' && view !== 'map' && view !== 'output') throw new BadRequest('Unknown context view.');
    return c.json(await engine.getRunContext(c.req.param('run'), view));
  });
  app.get('/api/runs/:run/results/:node', (c) => c.json(engine.getRunResult(c.req.param('run'), c.req.param('node'))));
  app.get('/api/runs/:run/history', (c) => c.json(engine.getRunHistory(c.req.param('run'))));
  app.get('/api/runs/:run/rounds/:round', (c) => {
    const { run, round } = c.req.param();
    if (!/^[1-9]\d*$/.test(round) || !Number.isSafeInteger(Number(round)))
      throw new BadRequest('round must be a positive integer.');
    return c.json(engine.getRunHistory(run, Number(round)));
  });
  app.post('/api/runs/:run/done', async (c) =>
    c.json(await engine.declareDone(c.req.param('run'), (await body(c, done)).result)),
  );
  app.post('/api/runs/:run/ask', async (c) => c.json(await engine.declareAsk(c.req.param('run'))));
}
