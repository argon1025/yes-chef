import type { Context, Hono } from 'hono';
import { z } from 'zod';
import { LANGUAGES, type PluginApi } from '../engine/types.js';
import { body, originOf, object, text, flag } from './body.js';
import { apiError, BadRequest } from './errors.js';

const fields = z.object({ name: text, values: object, withoutSecrets: flag.optional() });
const create = fields.extend({ plugin: text, type: text });
const patch = fields.partial();
const marketChange = z.discriminatedUnion('action', [
  z.strictObject({ action: z.literal('add'), name: text, url: text }),
  z.strictObject({ action: z.literal('rename'), id: text, name: text }),
  z.strictObject({ action: z.literal('remove'), id: text }),
]);
const target = z.strictObject({ market: text, id: text, version: text });
const change = z.union([
  target.extend({ action: z.enum(['install', 'update']), revision: text }),
  target.extend({ action: z.literal('remove') }),
]);
/**
 * Header appended to the icon. The plugin's SVG is an untrustworthy file, so directly opening the URL blocks
 * script execution from the app's source (no format inference, all resource blocking, sandbox).
 */
const ICON_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; sandbox",
  // The icon might change upon reloading the plugin, so we verify each time.
  'Cache-Control': 'no-cache',
};

function iconPart(c: Context): { kind: 'node' | 'source'; name: string } | undefined {
  const node = c.req.query('node');
  const source = c.req.query('source');
  if (node !== undefined && source !== undefined) {
    throw new BadRequest('Choose either node or source.');
  }
  if (node !== undefined) return { kind: 'node', name: node };
  if (source !== undefined) return { kind: 'source', name: source };
  return undefined;
}

// Only plugin-provided labels are localized on explicit request. API diagnostics are always English.
const locale = z.enum(LANGUAGES).optional();
function language(c: Context) {
  const value = locale.safeParse(c.req.query('language'));
  if (!value.success) throw new BadRequest('Unknown plugin language.');
  return value.data;
}

export function registerPluginRoutes(app: Hono, engine: PluginApi) {
  app.get('/api/plugin-markets', (c) => c.json(engine.listMarkets()));
  app.get('/api/plugin-market-settings', (c) => c.json(engine.marketSettings()));
  app.post('/api/plugin-markets/change', async (c) => {
    if (!c.req.header('Content-Type')?.toLowerCase().startsWith('application/json'))
      throw new BadRequest('A JSON request is required.');
    await engine.changeMarket(await body(c, marketChange));
    return c.body(null, 204);
  });
  app.get('/api/plugin-markets/:id', async (c) => c.json(await engine.browseMarket(c.req.param('id'))));
  app.post('/api/plugins/change', async (c) => {
    if (!c.req.header('Content-Type')?.toLowerCase().startsWith('application/json'))
      throw new BadRequest('A JSON request is required.');
    return c.json(await engine.changePlugin(await body(c, change), language(c)));
  });

  app.get('/api/plugins', (c) => c.json(engine.listPlugins(language(c))));

  app.post('/api/plugins/reload', async (c) => c.json(await engine.reloadPlugins(language(c))));

  app.get('/api/plugins/folder', (c) => c.json(engine.getPluginFolder()));

  app.get('/api/plugins/:id/icon', async (c) => {
    const icon = await engine.getPluginIcon(c.req.param('id'), iconPart(c));
    return icon
      ? c.body(icon.bytes, 200, { 'Content-Type': icon.type, ...ICON_HEADERS })
      : c.json(apiError('NOT_FOUND', { code: 'ICON_NOT_FOUND', message: 'Icon not found.' }), 404);
  });

  app.get('/api/profiles', (c) => c.json(engine.listProfiles()));
  app.post('/api/profiles', async (c) => c.json(await engine.createProfile(await body(c, create), ...originOf(c))));
  app.post('/api/profiles/:id/actions/:action', async (c) =>
    c.json(await engine.runProfileAction(c.req.param('id'), c.req.param('action'))),
  );
  app.put('/api/profiles/:id', async (c) => {
    const request = await body(c, patch);
    return c.json(await engine.updateProfile(c.req.param('id'), request, ...originOf(c)));
  });
  app.delete('/api/profiles/:id', async (c) => {
    await engine.deleteProfile(c.req.param('id'));
    return c.body(null, 204);
  });
}
