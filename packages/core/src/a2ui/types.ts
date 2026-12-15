import type { TextPart } from '../records.js';

/** The location within the agent's response text where an A2UI block is detected and validated. */
export interface A2uiProcessor {
  /** The A2UI instructions appended to the system prompt. */
  readonly promptSnippet: string;
  /**
   * Splits the text into segments intended for rendering on the screen. Incorrect blocks become `a2ui-error`
   * segments.
   */
  parse(text: string): TextPart[];
}
