import type { Hono } from 'hono';
import type { ConversationApi } from '../engine/types.js';

// Serve a single range so video and audio seeking do not load the entire file into memory.
function parseRange(range: string, size: number) {
  const match = /^bytes=(\d*)-(\d*)$/.exec(range);
  if (!match || !size || (!match[1] && !match[2])) return;
  const start = match[1] ? Number(match[1]) : Math.max(size - Number(match[2]), 0);
  const end = match[1] && match[2] ? Math.min(Number(match[2]), size - 1) : size - 1;
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start > end) return;
  return { start, end };
}

export function registerFileRoutes(app: Hono, engine: ConversationApi) {
  app.get('/api/tasks/:id/runs/:run/files/:fileID', async (c) => {
    const { id, run, fileID } = c.req.param();
    const { file, open } = engine.getTaskFile(id, run, fileID);
    const requested = c.req.header('range');
    const range = requested && parseRange(requested, file.size);
    if (requested && !range)
      return new Response(null, { status: 416, headers: { 'Content-Range': 'bytes */' + file.size } });
    const disposition =
      c.req.query('download') !== undefined || file.mediaType === 'application/octet-stream' ? 'attachment' : 'inline';
    const encoded = encodeURIComponent(file.filename).replaceAll("'", '%27');
    const headers = new Headers({
      'Content-Type': file.mediaType,
      'Content-Disposition': disposition + "; filename*=UTF-8''" + encoded,
      'Accept-Ranges': 'bytes',
      'X-Content-Type-Options': 'nosniff',
      'Cache-Control': 'private, no-store',
      'Cross-Origin-Resource-Policy': 'same-origin',
      'Content-Security-Policy': "default-src 'none'; frame-ancestors 'self'",
      'Content-Length': String(range ? range.end - range.start + 1 : file.size),
    });
    if (range) headers.set('Content-Range', 'bytes ' + range.start + '-' + range.end + '/' + file.size);
    const stream = c.req.method === 'HEAD' ? null : await open(range || undefined);
    return new Response(stream, { status: range ? 206 : 200, headers });
  });
}
