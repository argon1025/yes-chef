import type {
  AgentAdapter,
  AgentEvent,
  AgentRun,
  Handlers,
  ModelOption,
  Option,
  StartOptions,
} from '../agents/adapter.js';
import { CHAT_ID_ENV, RUN_ID_ENV } from '../agents/node-cli.js';

export interface FakeAdapterOptions {
  id?: string;
  name?: string;
  supports?: Partial<AgentAdapter['supports']>;
  /** The value returned by `models()`. Rejects on error. */
  models?: ModelOption[] | Error;
  permissionModes?: Option[];
  nodeDefaultPermission?: string;
}

/**
 * Test adapter that uses a mock main. Each launched process leaves a `FakeRun`, and the test sends events to it,
 * then triggers the stop hook and approval request.
 */
export class FakeAdapter implements AgentAdapter {
  readonly id: string;
  readonly name: string;
  readonly supports: AgentAdapter['supports'];
  /** In the order they were launched. */
  readonly runs: FakeRun[] = [];
  /** If present, the next `start` will throw this exception. */
  startError: Error | null = null;
  sendError: Error | null = null;
  modelList: ModelOption[] | Error;
  readonly modes: Option[];
  nodeDefaultPermission?: string;

  constructor(options: FakeAdapterOptions = {}) {
    this.id = options.id ?? 'claude';
    this.name = options.name ?? `Mock ${this.id}`;
    this.supports = { compact: true, stopHook: true, ...options.supports };
    this.modelList = options.models ?? [
      { id: 'model-a', label: 'Model A', default: true },
    ];
    this.nodeDefaultPermission = options.nodeDefaultPermission;
    this.modes = options.permissionModes ?? [
      { id: 'auto', label: 'Auto', default: true },
    ];
  }

  models(): Promise<ModelOption[]> {
    const list = this.modelList;
    return list instanceof Error ? Promise.reject(list) : Promise.resolve(list);
  }

  permissionModes(): Option[] {
    return this.modes;
  }

  start(options: StartOptions, handlers: Handlers): AgentRun {
    if (this.startError) {
      const error = this.startError;
      this.startError = null;
      throw error;
    }
    const run = new FakeRun(options, handlers);
    const error = this.sendError;
    if (error) {
      this.sendError = null;
      run.send = () => {
        throw error;
      };
    }
    this.runs.push(run);
    return run;
  }

  /** The most recently executed process */
  get last(): FakeRun {
    const run = this.runs.at(-1);
    if (!run) throw new Error(`${this.id} has no running process.`);
    return run;
  }
}

export class FakeRun implements AgentRun {
  /** Text received via 'send' */
  readonly sent: string[] = [];
  compacts = 0;
  interrupts = 0;
  closes = 0;
  /** Promise returned by 'compact()'. The test determines when it resolves. */
  compactResult: Promise<void> = Promise.resolve();

  constructor(
    readonly options: StartOptions,
    readonly handlers: Handlers,
  ) {}

  /** Node execution ID from process environment variables */
  get runId(): string {
    const run = this.options.env[RUN_ID_ENV];
    if (run === undefined) throw new Error('Missing node run ID.');
    return run;
  }

  /** Assistant conversation ID from process environment variables */
  get chatId(): string {
    const chat = this.options.env[CHAT_ID_ENV];
    if (chat === undefined)
      throw new Error('Missing assistant conversation ID.');
    return chat;
  }

  /** The process terminates on its own (ends without being explicitly closed). */
  exit(message: string | null = null): void {
    this.emit({ type: 'closed', message });
  }

  get closed(): boolean {
    return this.closes > 0;
  }

  send(text: string): void {
    this.sent.push(text);
  }

  compact(): Promise<void> {
    this.compacts += 1;
    return this.compactResult;
  }

  interrupt(): void {
    this.interrupts += 1;
  }

  close(): void {
    this.closes += 1;
  }

  emit(event: AgentEvent): void {
    this.handlers.onEvent(event);
  }

  session(sessionId: string): void {
    this.emit({ type: 'session', sessionId });
  }

  text(text: string): void {
    this.emit({ type: 'text', text });
  }

  /** Ends the turn. If `sessionCostUsd` is provided, it is added to the session's accumulated cost. */
  turnEnd(sessionCostUsd?: number): void {
    this.emit({
      type: 'turn-end',
      ok: true,
      ...(sessionCostUsd !== undefined && { sessionCostUsd }),
    });
  }

  turnFailed(message: string, sessionCostUsd?: number): void {
    this.emit({
      type: 'turn-end',
      ok: false,
      message,
      ...(sessionCostUsd !== undefined && { sessionCostUsd }),
    });
  }

  /**
   * The agent is attempting to stop. The turn ends if the stop hook is not blocked. Returns the text returned by
   * the hook (text on block, null otherwise). `sessionCostUsd` is applied to the session's accumulated cost when
   * the turn ends.
   */
  tryStop(sessionCostUsd?: number): string | null {
    const reply = this.handlers.onStop();
    if (reply === null) this.turnEnd(sessionCostUsd);
    return reply;
  }

  requestApproval(
    id: string,
    tool: string,
    input: unknown = {},
  ): { answer: Promise<boolean>; withdraw(): void } {
    const controller = new AbortController();
    const answer = this.handlers.onApproval({
      id,
      tool,
      input,
      signal: controller.signal,
    });
    return { answer, withdraw: () => controller.abort() };
  }
}
