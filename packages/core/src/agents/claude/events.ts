import type { SDKControlGetContextUsageResponse, SDKMessage, SDKResultMessage } from '@anthropic-ai/claude-agent-sdk';
import type { AgentEvent } from '../adapter.js';
import { SUBAGENT_TOOLS, SYNTHETIC_MODEL } from './subagents.js';

const CONTEXT_STEP_TOKENS = 1_000;

/** modelUsage includes subagents and cache activity. Thinking tokens are already part of outputTokens. */
export function sessionTokensOf(result: SDKResultMessage) {
  let total = 0;
  for (const usage of Object.values(result.modelUsage ?? {})) {
    if (!usage) return;
    const counts = [usage.inputTokens, usage.outputTokens, usage.cacheReadInputTokens, usage.cacheCreationInputTokens];
    if (counts.some((count) => !Number.isSafeInteger(count) || count < 0)) return;
    for (const count of counts) total += count;
  }
  if (total > 0) return total;
}

/**
 * Converts a single SDK message into an adapter event. Session ID, subagent, and context usage require inspecting
 * both incoming and outgoing messages, so the adapter creates them separately.
 */
export function toAgentEvents(message: SDKMessage): AgentEvent[] {
  if (message.type === 'system' && message.subtype === 'compact_boundary') {
    const { pre_tokens: preTokens, post_tokens } = message.compact_metadata;
    return [{ type: 'compact', preTokens, postTokens: post_tokens ?? null }];
  }

  if (message.type === 'assistant') {
    // Text and tool calls within the subagent are not passed along.
    if (message.parent_tool_use_id !== null) return [];

    const events: AgentEvent[] = [];
    let text = '';
    const flushText = () => {
      if (text.trim()) events.push({ type: 'text', text });
      text = '';
    };
    for (const block of message.message.content) {
      if (block.type === 'text') {
        text += block.text;
      } else if (block.type === 'tool_use') {
        flushText();
        const { name, input } = block;
        // Questions are displayed in the canUseTool's pending and response logs.
        if (name === 'AskUserQuestion') continue;
        events.push({ type: 'tool', name, input, startsSubagent: SUBAGENT_TOOLS.has(name) });
      }
    }
    flushText();
    return events;
  }

  if (message.type === 'result') {
    // This is the cumulative cost for the session. If a follow-up session is made, the cost from the previous turn is
    // already included, and results from errors or startup issues may be zero. The difference is calculated by the
    // workflow engine.
    const cost = typeof message.total_cost_usd === 'number' ? { sessionCostUsd: message.total_cost_usd } : {};
    if (message.subtype === 'success' && !message.is_error) {
      return [{ type: 'turn-end', ok: true, ...cost }];
    }
    const detail = message.subtype === 'success' ? message.result : message.errors.join('; ') || message.subtype;
    return [{ type: 'turn-end', ok: false, message: detail, ...cost }];
  }

  return [];
}

const tokenKeys = ['input_tokens', 'cache_creation_input_tokens', 'cache_read_input_tokens', 'output_tokens'] as const;
type TokenUsage = Partial<Record<(typeof tokenKeys)[number], number | null>>;
type ContextEvent = Extract<AgentEvent, { type: 'context' }>;

type ContextReport = Pick<
  SDKControlGetContextUsageResponse,
  'totalTokens' | 'maxTokens' | 'rawMaxTokens' | 'percentage'
>;

export class ContextMeter {
  private model: string | null = null;
  private windowTokens: number | null = null;
  private usedTokens = 0;

  fromResponse({ model, usage }: { model?: string; usage?: TokenUsage | null }): ContextEvent | null {
    if (!model || model === SYNTHETIC_MODEL || !usage) return null;
    const usedTokens = tokenKeys.reduce((sum, key) => sum + (usage[key] ?? 0), 0);
    if (usedTokens <= 0) return null;
    if (model === this.model && Math.abs(usedTokens - this.usedTokens) < CONTEXT_STEP_TOKENS) {
      return null;
    }

    this.model = model;
    this.usedTokens = usedTokens;
    return this.event();
  }

  fromReport(report: ContextReport & { model: string }): ContextEvent {
    this.model = report.model || this.model;
    this.windowTokens = contextWindowOf(report) ?? this.windowTokens;
    this.usedTokens = report.totalTokens;
    return this.event();
  }

  private event(): ContextEvent {
    return { type: 'context', usedTokens: this.usedTokens, windowTokens: this.windowTokens, model: this.model };
  }
}

/**
 * If the report window size is two, choose the side that matches the percentage. If both match, use the compact
 * window as the basis.
 */
export function contextWindowOf(report: ContextReport): number | null {
  const candidates = [report.rawMaxTokens, report.maxTokens].filter((tokens) => Number.isFinite(tokens) && tokens > 0);
  const first = candidates[0];
  if (first === undefined) return null;

  const off = (windowTokens: number) =>
    Math.abs(Math.round((report.totalTokens / windowTokens) * 100) - report.percentage);
  return candidates.reduce((best, candidate) => (off(candidate) < off(best) ? candidate : best), first);
}
