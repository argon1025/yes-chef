// Opens only values encrypted with this account's OS secure store. Secrets copied from another computer or account
// must be entered again.
import type { SecretBox } from '@yes-chef/core';

export interface SafeStorageLike {
  isEncryptionAvailable(): boolean;
  encryptString(text: string): Buffer;
  decryptString(encrypted: Buffer): string;
}

interface SafeSecretBoxOptions {
  fallback: SecretBox;
  warn?: (line: string) => void;
}

const PREFIX = 'safe:';
/**
 * A flag added before encryption and verified after decryption. Chromium's implementation treats byte sequences
 * without version markers as original plaintext and returns them unchanged. macOS and Linux AES-CBC decryption
 * does not verify integrity, so plaintext decrypted with a different key may appear error-free. Without this
 * flag, the system treats the text as incorrect and throws an error.
 */
const MARK = 'yes-chef:';
const BASE64 = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/;

// Error messages are logged and displayed, so they do not include the received text (ciphertext or plaintext). For
// the same reason, errors thrown by safeStorage are not set as the cause.
const notMine = () =>
  new Error('This secret was not encrypted with the OS secure store. It uses a different storage format.');
const broken = () => new Error('Cannot decrypt the corrupted secret.');
const unreadable = () =>
  new Error(
    'This computer cannot decrypt the secret with its OS secure store. If you moved the file from another computer or user account, re-enter the secret.',
  );

export function createSafeSecretBox(storage: SafeStorageLike, options: SafeSecretBoxOptions): SecretBox {
  if (!storage.isEncryptionAvailable()) {
    (options.warn ?? console.warn)(
      'The OS secure store is unavailable. Plugin profile secrets will be stored in plaintext.',
    );
    return options.fallback;
  }

  return {
    secure: true,
    encrypt(text) {
      let encrypted: Buffer;
      try {
        encrypted = storage.encryptString(`${MARK}${text}`);
      } catch {
        throw new Error('Could not encrypt the secret with the OS secure store.');
      }
      return `${PREFIX}${encrypted.toString('base64')}`;
    },
    decrypt(sealed) {
      if (!sealed.startsWith(PREFIX)) throw notMine();
      const payload = sealed.slice(PREFIX.length);
      if (payload === '' || !BASE64.test(payload)) throw broken();
      let text: string;
      try {
        text = storage.decryptString(Buffer.from(payload, 'base64'));
      } catch {
        throw unreadable();
      }
      if (!text.startsWith(MARK)) throw unreadable();
      return text.slice(MARK.length);
    },
  };
}
