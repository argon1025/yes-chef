/** Rules for the task conversation input field */

/**
 * Enter sends the text; Shift+Enter inserts a new line. Browser input that detects a composed character (e.g.,
 * Korean) only sends it when the character is finalized. The browser notifies us of a finalization key press via
 * `keyCode` 229.
 */
export function isSendKey(event: { key: string; shiftKey: boolean; isComposing: boolean; keyCode: number }): boolean {
  return event.key === 'Enter' && !event.shiftKey && !event.isComposing && event.keyCode !== 229;
}

/** The text to send, with leading and trailing whitespaces removed. If nothing remains, return null. */
export function messageText(text: string): string | null {
  const trimmed = text.trim();
  return trimmed === '' ? null : trimmed;
}
