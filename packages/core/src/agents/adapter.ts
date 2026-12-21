import type { Diagnostic } from '../errors.js';

/**
 * Agent adapter contract. The engine owns workflows, declarations, logs, and notifications. Adapters run agent
 * processes and translate their events.
 */

export interface Option {
  id: string;
  label: string;
  default?: boolean;
}

export interface AgentAdapter {
  readonly id: string;
  readonly name: string;
  readonly supports: {
    compact: boolean;
    /**
     * Whether to call `onStop` when pausing. If false, the workflow engine will request a declaration via message
     * after the turn ends.
     */
    stopHook: boolean;
  };
  /**
   * Returns only models that the user can select directly. Agent unavailability due to missing installation or
   * login requirements is distinguished as AgentUnavailableError.
   */
  models(): Promise<Option[]>;
  permissionModes(): Option[];
  /** Applies only when permissions are omitted in a task node. */
  readonly nodeDefaultPermission?: string;
  /**
   * Launches the agent process. It does not initiate a turn before calling `send`. Throws an
   * AgentUnavailableError if execution is not possible.
   */
  start(options: StartOptions, handlers: Handlers): AgentRun;
}

export interface AgentInfo extends Pick<AgentAdapter, 'id' | 'name' | 'supports' | 'nodeDefaultPermission'> {
  status: 'available' | 'not-installed' | 'login-required' | 'no-models' | 'error';
  models: Option[];
  permissionModes: Option[];
  error?: Diagnostic;
}

export interface StartOptions {
  cwd: string;
  /** Extra environment variables for the child process, including the run ID, API URL, and CLI path. */
  env: Record<string, string>;
  systemPrompt: string;
  model: string;
  permissionMode?: string;
  resumeSessionId?: string;
  denyMessage?: string;
  /**
   * Allow standalone `yes-chef` commands regardless of permission mode. Only the workflow assistant uses this option.
   */
  allowCli?: boolean;
}

export type SubagentStatus = 'running' | 'done' | 'failed' | 'stopped';

export interface SubagentSnapshot {
  id: string;
  parentId: string | null;
  title: string;
  kind: string | null;
  model: string | null;
  status: SubagentStatus;
  tokens: number | null;
  toolUses: number | null;
  durationMs: number | null;
}

export type AgentEvent =
  | { type: 'session'; sessionId: string }
  | { type: 'text'; text: string }
  | { type: 'tool'; name: string; input: unknown; startsSubagent: boolean }
  | { type: 'subagent'; agent: SubagentSnapshot }
  | { type: 'compact'; preTokens: number; postTokens: number | null }
  | { type: 'context'; usedTokens: number; windowTokens: number | null; model: string | null }
  /** A previous turn finished, but a follow-up still needs a response in this process. */
  | { type: 'turn-continued' }
  /**
   * Turn completed. If ended due to usage limits or API errors, returns `ok: false` with a reason. `sessionCostUsd`
   * is the accumulated cost (in US dollars) incurred during this session. It is provided only when the agent reports
   * it. The cost for this turn is calculated as the difference between the current and previous accumulated values.
   * This is an estimated cost converted from API fees and may differ from the actual billed amount for agents with a
   * subscription.
   */
  | { type: 'turn-end'; ok: true; sessionCostUsd?: number }
  | { type: 'turn-end'; ok: false; message: string; sessionCostUsd?: number }
  | { type: 'closed'; message: string | null };

export interface ApprovalInfo {
  id: string;
  tool: string;
  input: unknown;
}
export interface Approval extends ApprovalInfo {
  /** Notified when the agent withdraws a request. */
  signal: AbortSignal;
}

export interface UserQuestion {
  header: string;
  question: string;
  options: { label: string; description: string; preview?: string }[];
  multiSelect?: boolean;
  allowCustom: boolean;
  isSecret?: boolean;
}

export interface QuestionInfo {
  id: string;
  tool: string;
  questions: UserQuestion[];
}

export type PendingRequest = (ApprovalInfo & { questions?: never }) | (QuestionInfo & { input?: never });
/**
 * Stores the selected label in order of the question, or the directly entered answer. `false` indicates rejection
 * or skipping.
 */
export type UserReply = boolean | string[][];

export interface Handlers {
  onEvent(event: AgentEvent): void;
  onApproval(request: Approval): Promise<boolean>;
  onQuestion(request: QuestionInfo & { signal: AbortSignal }): Promise<string[][] | null>;
  onStop(): string | null;
}

export interface AgentRun {
  /** Sends a user message to start the turn. Messages sent during the turn are read sequentially by the agent. */
  send(text: string): void;
  /** Compresses the conversation. Does nothing if `supports.compact` is false. */
  compact(): Promise<void>;
  interrupt(): void;
  close(): void;
}

export class AgentUnavailableError extends Error {
  override name = 'AgentUnavailableError';
  constructor(
    message: string,
    readonly status: 'not-installed' | 'login-required' | 'error' = 'error',
  ) {
    super(message);
  }
}
