/**
 * Crypto layer — encryption at rest for provider credentials.
 *
 * Design:
 *  - THE ARCHIVE is single-owner. On first run, the owner sets a passphrase.
 *  - A random 256-bit "master key" is generated once and used to encrypt
 *    every account's OAuth tokens/session cookies (AES-GCM-256).
 *  - The master key itself is never stored in plaintext: it is wrapped
 *    (encrypted) with a key derived from the owner passphrase via PBKDF2,
 *    and the wrapped copy is what lives in D1.
 *  - Unwrapping the master key requires the passphrase, so a stolen D1
 *    export is useless without it (defense in depth, "user owns the data").
 *  - Never store a raw provider password. Only OAuth tokens / session
 *    cookies obtained through the user's own authenticated browser session.
 */

import type { EncryptedCredential } from '../../shared/types';

const PBKDF2_ITERATIONS = 210_000;
const CURRENT_KEY_VERSION = 1;

function b64encode(buf: ArrayBuffer | Uint8Array): string {
  const bytes = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  let binary = '';
  for (let i = 0; i < bytes.byteLength; i++) binary += String.fromCharCode(bytes[i]);
  return btoa(binary);
}

function b64decode(str: string): Uint8Array {
  const binary = atob(str);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

export function randomSaltB64(len = 16): string {
  const arr = new Uint8Array(len);
  crypto.getRandomValues(arr);
  return b64encode(arr);
}

/** Derive a 256-bit AES-GCM key from a passphrase + salt via PBKDF2-SHA256. */
async function deriveKeyFromPassphrase(passphrase: string, saltB64: string): Promise<CryptoKey> {
  const enc = new TextEncoder();
  const keyMaterial = await crypto.subtle.importKey(
    'raw',
    enc.encode(passphrase),
    'PBKDF2',
    false,
    ['deriveKey']
  );
  return crypto.subtle.deriveKey(
    {
      name: 'PBKDF2',
      salt: b64decode(saltB64),
      iterations: PBKDF2_ITERATIONS,
      hash: 'SHA-256',
    },
    keyMaterial,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt', 'wrapKey', 'unwrapKey']
  );
}

/** Hash a passphrase for login verification (separate from key derivation salt). */
export async function hashPassphrase(passphrase: string, saltB64: string): Promise<string> {
  const enc = new TextEncoder();
  const keyMaterial = await crypto.subtle.importKey(
    'raw',
    enc.encode(passphrase),
    'PBKDF2',
    false,
    ['deriveBits']
  );
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', salt: b64decode(saltB64), iterations: PBKDF2_ITERATIONS, hash: 'SHA-256' },
    keyMaterial,
    256
  );
  return b64encode(bits);
}

export async function generateMasterKey(): Promise<CryptoKey> {
  return crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, true, [
    'encrypt',
    'decrypt',
  ]);
}

export async function exportRawKey(key: CryptoKey): Promise<Uint8Array> {
  const raw = await crypto.subtle.exportKey('raw', key);
  return new Uint8Array(raw);
}

export async function importRawKey(raw: Uint8Array): Promise<CryptoKey> {
  return crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt']);
}

/** Wrap (encrypt) the master key using a passphrase-derived key. Returns b64 ciphertext + iv. */
export async function wrapMasterKey(
  masterKey: CryptoKey,
  passphrase: string,
  saltB64: string
): Promise<{ wrapped: string; iv: string }> {
  const wrappingKey = await deriveKeyFromPassphrase(passphrase, saltB64);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const raw = await exportRawKey(masterKey);
  const ciphertext = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, wrappingKey, raw);
  return { wrapped: b64encode(ciphertext), iv: b64encode(iv) };
}

/** Unwrap the master key given the passphrase. Throws if passphrase is wrong. */
export async function unwrapMasterKey(
  wrappedB64: string,
  ivB64: string,
  passphrase: string,
  saltB64: string
): Promise<CryptoKey> {
  const wrappingKey = await deriveKeyFromPassphrase(passphrase, saltB64);
  const plain = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: b64decode(ivB64) },
    wrappingKey,
    b64decode(wrappedB64)
  );
  return importRawKey(new Uint8Array(plain));
}

/** Encrypt an arbitrary JSON-serializable credential payload with the master key. */
export async function encryptCredential(
  masterKey: CryptoKey,
  payload: unknown
): Promise<EncryptedCredential> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const enc = new TextEncoder();
  const data = enc.encode(JSON.stringify(payload));
  const ciphertext = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, masterKey, data);
  return {
    ciphertext: b64encode(ciphertext),
    iv: b64encode(iv),
    keyVersion: CURRENT_KEY_VERSION,
    alg: 'AES-GCM-256',
  };
}

export async function decryptCredential<T = unknown>(
  masterKey: CryptoKey,
  cred: EncryptedCredential
): Promise<T> {
  const plain = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: b64decode(cred.iv) },
    masterKey,
    b64decode(cred.ciphertext)
  );
  const dec = new TextDecoder();
  return JSON.parse(dec.decode(plain)) as T;
}

/** SHA-256 content hash, used for dedupe + change detection (hex string). */
export async function sha256Hex(input: string): Promise<string> {
  const enc = new TextEncoder();
  const digest = await crypto.subtle.digest('SHA-256', enc.encode(input));
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}
