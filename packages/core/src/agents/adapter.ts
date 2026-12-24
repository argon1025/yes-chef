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

export interface ModelOption extends Option {
  /** Explicit choices advertised by this model. The CLI default is always implicit. */
  efforts?: string[];
}

export function modelOption(id: string, label: string, levels?: readonly unknown[]): ModelOption {
  if (!Array.isArray(levels)) return { id, label };
  const efforts = new Set<string>();
  for (const level of levels) {
    if (typeof level === 'string' && level && level.trim() === level && level !== 'default') efforts.add(level);
  }
  return efforts.size ? { id, label, efforts: [...efforts] } : { id, label };
}

/** Account limits are independent of a task's context window and estimated cost. */
export interface UsageWindow {
  minutes: number | null;
  usedPercent: number;
  resetsAt: string | null;
  model?: string;
}

export interface AgentUsage {
  plan?: string;
  windows: UsageWindow[];
}

/** Discard missing readings without turning them into zero usage. */
export function usageWindow(
  minutes: unknown,
  usedPercent: unknown,
  resetMs: number,
  model?: string,
): UsageWindow | null {
  if (typeof usedPercent !== 'number' || !Number.isFinite(usedPercent) || usedPercent < 0 || usedPercent > 100)
    return null;
  return {
    minutes: typeof minutes === 'number' && Number.isSafeInteger(minutes) && minutes > 0 ? minutes : null,
    usedPercent,
    resetsAt: resetMs > 0 ? new Date(resetMs).toJSON() : null,
    ...(model && { model }),
  };
}

export function usageReport(plan: unknown, readings: (UsageWindow | null)[]): AgentUsage | null {
  const windows = readings.filter((window) => window !== null);
  if (!windows.length) return null;
  return { windows, ...(typeof plan === 'string' && plan.trim() && plan !== 'unknown' && { plan }) };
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
  models(): Promise<ModelOption[]>;
  /** Read account usage without starting a turn. Null means no plan limits were reported. */
  usage?(signal: AbortSignal): Promise<AgentUsage | null>;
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
  models: ModelOption[];
  permissionModes: Option[];
  error?: Diagnostic;
}

export interface StartOptions {
  cwd: string;
  /** Extra environment variables for the child process, including the run ID, API URL, and CLI path. */
  env: Record<string, string>;
  systemPrompt: string;
  model: string;
  effort?: string;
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
  /** Cumulative input and output across the session, independent of current context size. */
  | { type: 'session-tokens'; total: number }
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
