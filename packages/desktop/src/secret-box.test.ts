import type { SecretBox } from '@yes-chef/core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createSafeSecretBox, type SafeStorageLike } from './secret-box.js';

const SECRET = 'sk-secret-value 123';
const VERSION = Buffer.from('v10');

/**
 * A fake implementation of Electron's `safeStorage`. Does not interact with actual keychains or DPAPI. XORs each byte
 * with the key and adds a version prefix (`v10`). Like Chromium, it treats unversioned bytes as plaintext.
 */
function fakeSafeStorage({ available = true, key = 0x5a } = {}) {
  const mix = (bytes: Uint8Array) =>
    Buffer.from(bytes.map((byte) => byte ^ key));
  return {
    isEncryptionAvailable: vi.fn(() => available),
    encryptString: vi.fn((text: string) =>
      Buffer.concat([VERSION, mix(Buffer.from(text, 'utf8'))]),
    ),
    decryptString: vi.fn((encrypted: Buffer) =>
      encrypted.subarray(0, VERSION.length).equals(VERSION)
        ? mix(encrypted.subarray(VERSION.length)).toString('utf8')
        : encrypted.toString('utf8'),
    ),
  } satisfies SafeStorageLike;
}

/** Stand-in for `plainSecretBox`. Check that the fallback is returned unchanged. */
const fallback: SecretBox = {
  secure: false,
  encrypt: (text) => `plain:${text}`,
  decrypt(sealed) {
    if (!sealed.startsWith('plain:'))
      throw new Error('not a plaintext payload');
    return sealed.slice('plain:'.length);
  },
};

function boxOf(storage = fakeSafeStorage()) {
  const warn = vi.fn<(line: string) => void>();
  return {
    box: createSafeSecretBox(storage, { fallback, warn }),
    storage,
    warn,
  };
}

/** Expect a nonempty error message that omits sensitive values. */
function expectRefused(run: () => unknown, ...hidden: string[]): void {
  let error: unknown;
  try {
    run();
  } catch (caught) {
    error = caught;
  }
  expect(error).toBeInstanceOf(Error);
  const { message } = error as Error;
  expect(message).not.toBe('');
  for (const text of hidden) {
    if (text !== '') expect(message).not.toContain(text);
  }
}

describe('createSafeSecretBox', () => {
  describe('uses OS secure storage when available', () => {
    it('prefixes base64 ciphertext with safe: and round-trips the original text', () => {
      const { box, storage } = boxOf();
      expect(box.secure).toBe(true);

      for (const text of [
        SECRET,
        '',
        'first line\nsecond line',
        '🔑',
        'plain:abc',
      ]) {
        const sealed = box.encrypt(text);
        const encrypted = storage.encryptString.mock.results.at(-1)?.value;

        expect(sealed).toMatch(/^safe:[A-Za-z0-9+/]+={0,2}$/);
        expect(Buffer.from(sealed.slice('safe:'.length), 'base64')).toEqual(
          encrypted,
        );
        if (text !== '') expect(sealed).not.toContain(text);
        expect(box.decrypt(sealed)).toBe(text);
      }
    });

    it('rejects values without the safe: prefix before calling safeStorage', () => {
      const { box, storage } = boxOf();
      const sealed = box.encrypt(SECRET);

      for (const other of [
        fallback.encrypt(SECRET),
        SECRET,
        '',
        `SAFE:${sealed.slice('safe:'.length)}`,
      ]) {
        expectRefused(() => box.decrypt(other), other, SECRET);
      }
      expect(storage.decryptString).not.toHaveBeenCalled();
    });

    it('rejects safe: when empty or not valid base64', () => {
      const { box, storage } = boxOf();

      for (const broken of [
        'safe:',
        'safe:%%not-base64%%',
        'safe:YWJ',
        'safe:YW=j',
        'safe:YWJj ',
        'safe:YWJj\n',
      ]) {
        expectRefused(() => box.decrypt(broken), broken.trim());
      }
      expect(storage.decryptString).not.toHaveBeenCalled();
    });

    it('keeps safeStorage error details out of decryption errors', () => {
      const { box, storage } = boxOf();
      const sealed = box.encrypt(SECRET);
      storage.decryptString.mockImplementation((encrypted: Buffer) => {
        throw new Error(
          `mock-keychain-error ${encrypted.toString('base64')} ${SECRET}`,
        );
      });

      expectRefused(
        () => box.decrypt(sealed),
        sealed,
        sealed.slice('safe:'.length),
        SECRET,
        'mock-keychain-error',
      );
    });

    it('rejects text decrypted with a different key even if safeStorage returns it', () => {
      const { box } = boxOf();
      const elsewhere = boxOf(fakeSafeStorage({ key: 0x33 })).box.encrypt(
        SECRET,
      );

      expectRefused(() => box.decrypt(elsewhere), elsewhere, SECRET);
    });

    it('rejects unversioned bytes that safeStorage returns as plaintext', () => {
      const { box, storage } = boxOf();
      const raw = `safe:${Buffer.from(SECRET, 'utf8').toString('base64')}`;

      expectRefused(() => box.decrypt(raw), raw, SECRET);
      expect(storage.decryptString).toHaveBeenCalledOnce();
    });

    it('throws if encryption fails and does not include plaintext in the message', () => {
      const { box, storage } = boxOf();
      storage.encryptString.mockImplementation((text: string) => {
        throw new Error(`encryption failed: ${text}`);
      });

      expectRefused(() => box.encrypt(SECRET), SECRET, 'encryption failed');
    });

    it('checks availability once at creation and emits no warning', () => {
      const { box, storage, warn } = boxOf();
      storage.isEncryptionAvailable.mockReturnValue(false);

      expect(box.decrypt(box.encrypt(SECRET))).toBe(SECRET);
      expect(box.decrypt(box.encrypt(SECRET))).toBe(SECRET);
      expect(storage.isEncryptionAvailable).toHaveBeenCalledOnce();
      expect(warn).not.toHaveBeenCalled();
    });
  });

  describe('when OS secure storage is unavailable', () => {
    it('returns the plaintext box unchanged without encrypting it with safeStorage', () => {
      const { box, storage } = boxOf(fakeSafeStorage({ available: false }));

      expect(box).toBe(fallback);
      expect(box.secure).toBe(false);
      expect(box.decrypt(box.encrypt(SECRET))).toBe(SECRET);
      expect(storage.encryptString).not.toHaveBeenCalled();
      expect(storage.decryptString).not.toHaveBeenCalled();
    });

    it('leaves a single warning message', () => {
      const { box, warn } = boxOf(fakeSafeStorage({ available: false }));
      box.encrypt(SECRET);

      expect(warn).toHaveBeenCalledOnce();
      const [line] = warn.mock.calls[0] ?? [];
      expect(line).toEqual(expect.any(String));
      expect(line).not.toContain('\n');
      expect(line).not.toContain(SECRET);
    });

    describe('when no warning handler is supplied', () => {
      afterEach(() => {
        vi.restoreAllMocks();
      });

      it('logs the warning to console.warn', () => {
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});

        createSafeSecretBox(fakeSafeStorage({ available: false }), {
          fallback,
        });

        expect(warn).toHaveBeenCalledOnce();
      });
    });
  });
});
