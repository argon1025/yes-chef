import { describe, expect, it } from 'vitest';
import { isSendKey, messageText } from './message';

const key = (patch: Partial<Parameters<typeof isSendKey>[0]> = {}) => ({
  key: 'Enter',
  shiftKey: false,
  isComposing: false,
  keyCode: 13,
  ...patch,
});

describe('isSendKey', () => {
  it('sends enter', () => {
    expect(isSendKey(key())).toBe(true);
  });

  it('does not send shift+enter as it changes line', () => {
    expect(isSendKey(key({ shiftKey: true }))).toBe(false);
  });

  it('enter during character combination only confirms characters', () => {
    expect(isSendKey(key({ isComposing: true }))).toBe(false);
    // Some browsers also recognize Enter key press as keyCode 229 to complete a combination
    expect(isSendKey(key({ keyCode: 229 }))).toBe(false);
  });

  it('does not send any other key', () => {
    expect(isSendKey(key({ key: 'a', keyCode: 65 }))).toBe(false);
  });
});

describe('messageText', () => {
  it('returns trimmed text, null if empty string', () => {
    expect(messageText('  Please fix it\n')).toBe('Please fix it');
    expect(messageText(' \n ')).toBeNull();
  });
});
