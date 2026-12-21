import type { JsonValue } from './definition.ts';
import type { ValueRef } from './values.ts';

/** A pass belongs to one review interval, not to a session or to the whole task. */
export type Round = { loop: string; number: number };

export function sameRound(a: Round | undefined, b: Round) {
  return a?.loop === b.loop && a.number === b.number;
}

export type Location =
  | { kind: 'text'; start: number; end: number; quote: string }
  /** Points and rectangles use fractions of the original image, independent of preview size. */
  | { kind: 'point'; x: number; y: number }
  | { kind: 'area'; x: number; y: number; width: number; height: number }
  | { kind: 'page'; page: number }
  | { kind: 'time'; startMs: number; endMs?: number }
  | { kind: 'cell'; row: number; column: number };

/** A location identifies the part being discussed. The producer still submits its complete result. */
export type FeedbackTarget = { ref: ValueRef; location?: Location; message: string };
export type RoundInput = { instruction?: string; targets?: FeedbackTarget[]; data?: JsonValue };

/** Neither action can supply a result or override a producer's schema. */
export type ReviewDecision = { action: 'finish' } | { action: 'repeat'; input: RoundInput };

export type HistoryEntry = { runID: string; node: string; round?: Round; result?: JsonValue; input?: RoundInput };
