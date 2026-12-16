import { Hono } from 'hono';
import { describe, expect, it } from 'vitest';
import { originGuard } from './origin-guard.js';

const PORT = 4720;

function setup(dev = false) {
  const app = new Hono();
  app.use('*', originGuard({ port: PORT, dev }));
  app.get('/api/ping', (c) => c.text('pong'));
  return (headers: Record<string, string>) =>
    app.request('/api/ping', { headers });
}

describe('originGuard', () => {
  it.each([`127.0.0.1:${PORT}`, `localhost:${PORT}`])(
    'passes when host is %s and origin is absent (CLI, script)',
    async (host) => {
      const response = await setup()({ host });

      expect(response.status).toBe(200);
    },
  );

  it.each([`http://127.0.0.1:${PORT}`, `http://localhost:${PORT}`])(
    "passes when server's origin is %s",
    async (origin) => {
      const response = await setup()({ host: `127.0.0.1:${PORT}`, origin });

      expect(response.status).toBe(200);
    },
  );

  it.each([
    'evil.example.com',
    `evil.example.com:${PORT}`,
    '127.0.0.1:9999',
    '127.0.0.1',
    `127.0.0.1.evil.example.com:${PORT}`,
  ])('rejects with 403 FORBIDDEN_ORIGIN when host is %s', async (host) => {
    const response = await setup()({ host });

    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({
      error: {
        code: 'FORBIDDEN_ORIGIN',
        reason: 'LOCAL_ONLY',
        message: expect.any(String),
      },
    });
  });

  it('rejects when host header is missing', async () => {
    const response = await setup()({});

    expect(response.status).toBe(403);
  });

  it.each([
    'https://evil.example.com',
    `http://evil.example.com:${PORT}`,
    'http://localhost:5173',
    `https://127.0.0.1:${PORT}`,
    `http://127.0.0.1:${PORT}.evil.example.com`,
    'null',
  ])('rejects when origin is from another site %s', async (origin) => {
    const response = await setup()({ host: `127.0.0.1:${PORT}`, origin });

    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({
      error: { code: 'FORBIDDEN_ORIGIN' },
    });
  });

  it('checks port value each request through a function (knows port only after opening)', async () => {
    let port = 0;
    const app = new Hono();
    app.use('*', originGuard({ port: () => port }));
    app.get('/api/ping', (c) => c.text('pong'));
    const request = () =>
      app.request('/api/ping', {
        headers: { host: '127.0.0.1:5000', origin: 'http://localhost:5000' },
      });

    const before = await request();
    port = 5000;
    const after = await request();

    expect(before.status).toBe(403);
    expect(after.status).toBe(200);
  });

  describe('keeps development mode active', () => {
    it.each([
      ['localhost:5173', 'http://localhost:5173'],
      ['127.0.0.1:5173', 'http://127.0.0.1:5173'],
      [`127.0.0.1:${PORT}`, 'http://localhost:5173'],
      ['localhost:3000', undefined],
      ['localhost', 'http://localhost'],
    ])(
      'accepts local Host %s and Origin %s even when the ports differ',
      async (host, origin) => {
        const response = await setup(true)({
          host,
          ...(origin === undefined ? {} : { origin }),
        });

        expect(response.status).toBe(200);
      },
    );

    it.each([
      ['evil.example.com:5173', undefined],
      ['localhost.evil.example.com:5173', undefined],
      ['localhost:5173', 'https://evil.example.com'],
      ['localhost:5173', 'http://localhost.evil.example.com:5173'],
      ['localhost:5173', 'http://localhost:5173/x'],
      ['localhost:5173', 'null'],
    ])('rejects nonlocal Host %s or Origin %s', async (host, origin) => {
      const response = await setup(true)({
        host,
        ...(origin === undefined ? {} : { origin }),
      });

      expect(response.status).toBe(403);
    });
  });
});
