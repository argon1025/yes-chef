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

/**
 * Files on the clipboard. Spreadsheets and documents add a picture next to the copied text, so formatted text wins.
 * A copied web image has HTML but no plain text and still counts as a file.
 */
export function pastedFiles(data: Pick<DataTransfer, 'files' | 'getData'> | null): File[] {
  if (!data?.files.length || (data.getData('text/html') && data.getData('text/plain'))) return [];
  return Array.from(data.files);
}

/** Dropped files, or null when a folder is included. The browser lists a folder as a file that cannot be read. */
export function droppedFiles(data: Pick<DataTransfer, 'files' | 'items'>): File[] | null {
  const folder = Array.from(data.items).some((item) => item.webkitGetAsEntry()?.isDirectory);
  return folder ? null : Array.from(data.files);
}
