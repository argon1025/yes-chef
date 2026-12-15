import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { connect } from 'node:net';
import { networkInterfaces, tmpdir } from 'node:os';
import { join } from 'node:path';
import { Hono } from 'hono';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { StreamEvent } from '../api-types.js';
import type { EngineApi } from '../engine/types.js';
import { createApp } from './app.js';
import { serveApp } from './server.js';

const opened: { close(): Promise<void> }[] = [];

afterEach(async () => {
  await Promise.all(opened.splice(0).map((server) => server.close()));
});

/** Opens on port 0, and the app then checks for a host port assigned by the OS. */
async function start(
  engine: Partial<EngineApi> = {},
  options: { viewDir?: string } = {},
) {
  let port = 0;
  const app = createApp({
    engine: { ...engine, system: { version: '0.1.0' } } as EngineApi,
    port: () => port,
    viewDir: options.viewDir,
  });
  const server = await serveApp(app, 0);
  opened.push(server);
  port = server.port;
  return { server, url: `http://127.0.0.1:${port}` };
}

/** Whether a TCP connection can be established to that address and port. */
function reachable(host: string, port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = connect({ host, port });
    socket.once('connect', () => {
      socket.destroy();
      resolve(true);
    });
    socket.once('error', () => resolve(false));
  });
}

/** `fetch` sends the host and path exactly as provided, without modification. */
function rawGet(port: number, path: string, host = `127.0.0.1:${port}`) {
  return new Promise<string>((resolve, reject) => {
    const socket = connect({ host: '127.0.0.1', port });
    let received = '';
    socket.setEncoding('utf8');
    socket.on('data', (chunk: string) => (received += chunk));
    socket.once('end', () => resolve(received));
    socket.once('error', reject);
    socket.write(
      `GET ${path} HTTP/1.1\r\nHost: ${host}\r\nConnection: close\r\n\r\n`,
    );
  });
}

describe('serveApp', () => {
  it('assigns an OS-chosen port and app checks that port for host', async () => {
    const { server, url } = await start();

    const response = await fetch(`${url}/api/health`);

    expect(server.port).toBeGreaterThan(0);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      ok: true,
      name: 'yes-chef',
      port: server.port,
      version: '0.1.0',
    });
  });

  it('accepts localhost but rejects any other domain', async () => {
    const { server } = await start();

    const local = await rawGet(
      server.port,
      '/api/health',
      `localhost:${server.port}`,
    );
    const rebound = await rawGet(
      server.port,
      '/api/health',
      `evil.example.com:${server.port}`,
    );

    expect(local).toMatch(/^HTTP\/1\.1 200/);
    expect(rebound).toMatch(/^HTTP\/1\.1 403/);
    expect(rebound).toContain('FORBIDDEN_ORIGIN');
  });

  it('opens only on 127.0.0.1 and no connection is possible elsewhere', async () => {
    const { server } = await start();
    // Also verifies using this computer's network address (connects if bound to 0.0.0.0).
    const lan = Object.values(networkInterfaces())
      .flat()
      .find((info) => info && !info.internal && info.family === 'IPv4');

    expect(await reachable('127.0.0.1', server.port)).toBe(true);
    expect(await reachable('::1', server.port)).toBe(false);
    if (lan) expect(await reachable(lan.address, server.port)).toBe(false);
  });

  it('rejects with error if port is already in use', async () => {
    const first = await serveApp(new Hono(), 0);
    opened.push(first);

    const second = serveApp(new Hono(), first.port);

    await expect(second).rejects.toThrow(String(first.port));
    await expect(second).rejects.toMatchObject({
      cause: { code: 'EADDRINUSE' },
    });
  });

  it('sends SSE via socket and ends subscription when client disconnects', async () => {
    const listeners = new Set<(event: StreamEvent) => void>();
    const unsubscribe = vi.fn();
    const { url } = await start({
      subscribe(listener) {
        listeners.add(listener);
        return unsubscribe;
      },
    });
    const controller = new AbortController();
    const response = await fetch(`${url}/api/stream`, {
      signal: controller.signal,
    });
    const reader = response
      .body!.pipeThrough(new TextDecoderStream())
      .getReader();
    let received = '';
    while (!received.includes(': connected')) {
      received += (await reader.read()).value ?? '';
    }

    for (const listener of listeners) listener({ type: 'workflows' });
    while (!received.includes('data: ')) {
      received += (await reader.read()).value ?? '';
    }
    controller.abort();

    expect(received).toContain('data: {"type":"workflows"}\n\n');
    await vi.waitFor(() => expect(unsubscribe).toHaveBeenCalledOnce());
  });

  it('closes all open SSE connections and ends subscription', async () => {
    const unsubscribe = vi.fn();
    const { server, url } = await start({ subscribe: () => unsubscribe });
    const response = await fetch(`${url}/api/stream`);
    const reader = response.body!.getReader();
    await reader.read();

    await server.close();
    opened.splice(opened.indexOf(server), 1);

    await vi.waitFor(() => expect(unsubscribe).toHaveBeenCalledOnce());
    expect(await reachable('127.0.0.1', server.port)).toBe(false);
  });

  it('returns file outside UI directory when .. Is directly included in request path', async () => {
    const root = mkdtempSync(join(tmpdir(), 'yes-chef-view-'));
    try {
      const viewDir = join(root, 'view');
      mkdirSync(viewDir);
      writeFileSync(join(viewDir, 'index.html'), '<!doctype html>');
      writeFileSync(join(root, 'secret.txt'), 'SECRET');
      const { server } = await start({}, { viewDir });

      for (const path of [
        '/../secret.txt',
        '/view/../../secret.txt',
        '/%2e%2e/secret.txt',
        '/..%2fsecret.txt',
        '/..\\secret.txt',
      ]) {
        expect(await rawGet(server.port, path)).not.toContain('SECRET');
      }
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
