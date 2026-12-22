import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { errorMessage } from '../../errors.js';
import { isObject, type Fields } from '../../json.js';
import { AgentUnavailableError } from '../adapter.js';
import { requireExecutable, type Env } from '../env.js';

type RequestId = number | string;
export class CodexRequestError extends Error {
  constructor(
    readonly code: unknown,
    message: string,
  ) {
    super(message);
  }
}

interface Listener {
  notify(method: string, params: Fields): void;
  request(method: string, params: Fields, signal: AbortSignal): Promise<unknown>;
  failed(message: string): void;
}

// Only limits request-response. Does not impose time limits on actual model execution or user approval waiting.
export const RPC_TIMEOUT_MS = 30_000;

/** Communicates independently with the app-server over JSONL for each run or metadata query. */
export class CodexServer {
  private readonly child;
  private sequence = 0;
  private pending = new Map<number, PromiseWithResolvers<Fields>>();
  private requests = new Map<RequestId, AbortController>();
  private closed = false;

  constructor(
    env: Env,
    cwd?: string,
    private listener?: Listener,
  ) {
    const child = (this.child = spawn(requireExecutable('codex', env), ['app-server'], {
      env,
      cwd,
      windowsHide: true,
      stdio: ['pipe', 'pipe', 'ignore'],
    }));
    const fail = (error: Error) => this.close(error);
    child.on('error', fail);
    child.stdin.on('error', fail);
    const lines = createInterface({ input: child.stdout, crlfDelay: Infinity });
    lines.on('error', fail);
    lines.on('line', (line) => {
      if (this.closed || !line.trim()) return;
      try {
        const message: unknown = JSON.parse(line);
        if (!isObject(message)) throw new Error();
        this.receive(message);
      } catch {
        this.close(new Error('Could not read the Codex response.'));
      }
    });
    child.once('close', (code) => this.close(new Error(`The Codex process exited with code ${code}.`)));
  }

  async initialize() {
    await this.call('initialize', {
      clientInfo: { name: 'yes_chef', title: 'yes-chef', version: '1.0.0' },
      // Experimental API is only required when registering the yes_chef tool.
      capabilities: { experimentalApi: !!this.listener, requestAttestation: false },
    });
    this.write({ method: 'initialized' });
  }

  async accountType() {
    // The CLI can list models before login and external providers may not require an OpenAI account.
    const auth = await this.call('account/read', { refreshToken: false });
    if (typeof auth.requiresOpenaiAuth !== 'boolean' || !('account' in auth))
      throw new Error('Could not check the Codex account status.');
    if (auth.requiresOpenaiAuth && !auth.account)
      throw new AgentUnavailableError('Sign in to Codex.', 'login-required');
    return isObject(auth.account) ? auth.account.type : null;
  }

  call(method: string, params: Fields): Promise<Fields> {
    if (this.closed) return Promise.reject(new Error('The Codex connection closed.'));
    const id = ++this.sequence;
    const pending = Promise.withResolvers<Fields>();
    this.pending.set(id, pending);
    const timer = setTimeout(() => {
      this.pending.delete(id);
      pending.reject(new Error(`Codex did not respond to ${method}.`));
    }, RPC_TIMEOUT_MS);
    this.write({ id, method, params });
    return pending.promise.finally(() => clearTimeout(timer));
  }

  private write(message: Fields) {
    if (!this.closed) this.child.stdin.write(JSON.stringify(message) + '\n');
  }

  private receive({ id, method, params, result, error }: Fields) {
    if (typeof method !== 'string') {
      if (typeof id !== 'number') return;
      const pending = this.pending.get(id);
      if (!pending) return;
      this.pending.delete(id);
      if (isObject(error) && typeof error.message === 'string')
        pending.reject(new CodexRequestError(error.code, error.message));
      else if (isObject(result)) pending.resolve(result);
      else pending.reject(new Error('Invalid Codex response format.'));
      return;
    }
    const body = isObject(params) ? params : {};
    if (typeof id === 'string' || typeof id === 'number') {
      void this.respond(id, method, body);
    } else if (method === 'serverRequest/resolved') {
      const key = body.requestId;
      if (typeof key === 'string' || typeof key === 'number') this.requests.get(key)?.abort();
    } else {
      this.listener?.notify(method, body);
    }
  }

  private async respond(id: RequestId, method: string, params: Fields) {
    const controller = new AbortController();
    this.requests.set(id, controller);
    const { signal } = controller;
    try {
      const result = await this.listener?.request(method, params, signal);
      if (signal.aborted) return;
      if (result === undefined) this.write({ id, error: { code: -32601, message: 'Unsupported method' } });
      else this.write({ id, result });
    } catch (error) {
      if (!signal.aborted) this.write({ id, error: { code: -32603, message: errorMessage(error) } });
    } finally {
      this.requests.delete(id);
    }
  }

  close(error?: Error) {
    if (this.closed) return;
    this.closed = true;
    for (const item of this.pending.values()) item.reject(error ?? new Error('The Codex connection closed.'));
    this.pending.clear();
    for (const request of this.requests.values()) request.abort();
    this.requests.clear();
    // Closes stdin to grant time for session recording. Only forcibly terminates processes that do not respond on
    // exit.
    this.child.stdin.end();
    if (this.child.exitCode === null && this.child.signalCode === null) {
      const timer = setTimeout(() => this.child.kill('SIGKILL'), 3_000).unref();
      this.child.once('exit', () => clearTimeout(timer));
    }
    if (error) this.listener?.failed(error.message);
  }
}
