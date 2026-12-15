import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { getRequestListener } from '@hono/node-server';
import type { Hono } from 'hono';

/** Listen only on the loopback address because the API has no authentication. */
const HOSTNAME = '127.0.0.1';

interface RunningServer {
  /** Actually assigns a port. If port 0 is passed, the OS selects an appropriate port. */
  port: number;
  /** Upon receiving no new connection, terminates after closing all existing connections up to SSE. */
  close(): Promise<void>;
}

/** Launches the app at `127.0.0.1:<port>`. Rejects with an error if the port is already in use. */
export function serveApp(app: Hono, port: number): Promise<RunningServer> {
  const server = createServer(getRequestListener(app.fetch));

  return new Promise((resolve, reject) => {
    const onError = (error: NodeJS.ErrnoException) => {
      reject(
        error.code === 'EADDRINUSE'
          ? new Error(`Another process is listening on port ${port}. Choose a different port in Settings.`, {
              cause: error,
            })
          : error,
      );
    };
    server.once('error', onError);
    server.listen(port, HOSTNAME, () => {
      server.off('error', onError);
      resolve({
        port: (server.address() as AddressInfo).port,
        close: () =>
          new Promise<void>((done, fail) => {
            server.close((error) => (error ? fail(error) : done()));
            // If a non-terminating response remains, like in SSE, closes all connections to ensure the close
            // operation completes.
            server.closeAllConnections();
          }),
      });
    });
  });
}
