import type { Context, Hono } from 'hono';
import { z } from 'zod';
import type { DeclareResponse, HumanAction, TaskStatus } from '../api-types.js';
import type { ConversationApi } from '../engine/types.js';
import { defined } from '../json.js';
import { body, flag, text } from './body.js';
import { BadRequest } from './errors.js';

const status = z
  .enum(['queued', 'running', 'waiting', 'action-required', 'stopped', 'finished'] satisfies TaskStatus[])
  .optional();
const actions = ['proceed', 'rerun', 'close', 'resume', 'interrupt'] as const satisfies readonly HumanAction[];
const message = z.object({ text, display: text.optional() });
const chatMessage = z.strictObject({
  text,
  permission: text.optional(),
  workflows: z.array(z.string('must be an array of strings.'), 'must be an array of strings.').optional(),
});
const chat = chatMessage.extend({ agent: text, model: text });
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

function declared(c: Context, response: DeclareResponse) {
  return c.json(response, response.ok ? 200 : 422);
}

export function registerConversationRoutes(app: Hono, engine: ConversationApi) {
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
  app.post('/api/tasks/:id/message', async (c) => {
    const { text, display } = await body(c, message);
    return c.json(await engine.sendMessage(c.req.param('id'), text, display));
  });
  for (const action of actions) {
    app.post(`/api/tasks/:id/${action}`, async (c) => c.json(await engine[action](c.req.param('id'))));
  }

  app.get('/api/chats', (c) => c.json(engine.listChats()));
  app.post('/api/chats', async (c) => c.json(await engine.createChat(await body(c, chat))));
  app.get('/api/chats/:id', (c) => c.json(engine.getChat(c.req.param('id'))));
  app.get('/api/chats/:id/events', async (c) => c.json(await engine.getChatEvents(c.req.param('id'), after(c))));
  app.post('/api/chats/:id/message', async (c) =>
    c.json(await engine.sendChatMessage(c.req.param('id'), await body(c, chatMessage))),
  );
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
  app.post('/api/runs/:run/done', async (c) =>
    declared(c, await engine.declareDone(c.req.param('run'), (await body(c, done)).result)),
  );
  app.post('/api/runs/:run/ask', async (c) => declared(c, await engine.declareAsk(c.req.param('run'))));
}
