import { describe, expect, it } from 'vitest';
import { plainSecretBox } from './secret-box.js';

describe('plainSecretBox', () => {
  it('identifies as non-encrypted implementation', () => {
    expect(plainSecretBox().secure).toBe(false);
  });

  it('returns plain text unchanged', () => {
    const box = plainSecretBox();
    for (const text of ['', 'abc', '"token"', 'plain:abc', '{"a":[1,2]}']) {
      expect(box.decrypt(box.encrypt(text))).toBe(text);
    }
  });

  it("prefixes to indicate it's plain text from a plain implementation", () => {
    expect(plainSecretBox().encrypt('abc')).toBe('plain:abc');
  });

  it('throws if attempting to decrypt text from another implementation', () => {
    const box = plainSecretBox();
    expect(() => box.decrypt('safe:AAAA')).toThrow();
    expect(() => box.decrypt('abc')).toThrow();
    expect(() => box.decrypt('')).toThrow();
  });

  it('does not include undecryptable text in error message', () => {
    let message = '';
    try {
      plainSecretBox().decrypt('safe:private-token');
    } catch (error) {
      message = (error as Error).message;
    }
    expect(message).toContain('Expected a plaintext secret');
    expect(message).not.toContain('private-token');
  });
});
