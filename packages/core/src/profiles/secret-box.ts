/**
 * Desktop supplies the Electron safeStorage implementation so Core can run without Electron.
 *
 * - Prefix each value with its storage format (`plain:` for plaintext or `safe:` for base64 ciphertext).
 * - Reject unknown prefixes and failed decryptions, including files moved across keychains or accounts.
 * - Keep plaintext and ciphertext out of errors because messages can reach both logs and the UI.
 * - Return a JSON-safe string, preferably a single line of ASCII.
 *
 * When OS storage is unavailable, Desktop falls back to plaintext and reports `secure: false` to the UI.
 */
import type { SecretBox } from './types.js';

const PLAIN_PREFIX = 'plain:';

/** Prefix plaintext with `plain:` for development and tests without Electron. */
export function plainSecretBox(): SecretBox {
  return {
    secure: false,
    encrypt: (text) => `${PLAIN_PREFIX}${text}`,
    decrypt(sealed) {
      if (!sealed.startsWith(PLAIN_PREFIX)) {
        throw new Error('Expected a plaintext secret. This value was encrypted using a different method.');
      }
      return sealed.slice(PLAIN_PREFIX.length);
    },
  };
}
