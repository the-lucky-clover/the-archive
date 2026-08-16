/**
 * Single-owner authentication.
 *
 * THE ARCHIVE has exactly one owner (it is a personal archive, not a
 * multi-tenant SaaS). On first boot the owner sets a passphrase which wraps
 * a randomly generated master encryption key (see lib/crypto.ts). Every
 * subsequent login unwraps that master key and stashes the raw key bytes in
 * KV under the session id for the session lifetime, so later requests don't
 * need to re-derive it from the passphrase on every call. KV is only
 * reachable from within this Worker, never exposed to the client.
 */

import type { Context } from 'hono';
import { getCookie, setCookie, deleteCookie } from 'hono/cookie';
import {
  generateMasterKey,
  wrapMasterKey,
  unwrapMasterKey,
  hashPassphrase,
  randomSaltB64,
  exportRawKey,
  importRawKey,
} from './crypto';
import { newId, nowIso } from './ids';
import type { AppEnv } from '../types';

const SESSION_COOKIE = 'archive_session';
const SESSION_TTL_SECONDS = 60 * 60 * 24 * 30; // 30 days

function b64encode(buf: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < buf.byteLength; i++) binary += String.fromCharCode(buf[i]);
  return btoa(binary);
}
function b64decode(str: string): Uint8Array {
  const binary = atob(str);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

export async function isOwnerConfigured(db: D1Database): Promise<boolean> {
  const row = await db.prepare('SELECT id FROM owner WHERE id = 1').first();
  return !!row;
}

/** First-run setup: owner picks a passphrase. Generates + wraps a new master key. */
export async function setupOwner(db: D1Database, passphrase: string) {
  const existing = await isOwnerConfigured(db);
  if (existing) throw new Error('Owner already configured');

  const passphraseSalt = randomSaltB64();
  const passphraseHash = await hashPassphrase(passphrase, passphraseSalt);

  const masterKey = await generateMasterKey();
  const { wrapped, iv } = await wrapMasterKey(masterKey, passphrase, passphraseSalt);

  await db
    .prepare(
      `INSERT INTO owner (id, passphrase_hash, passphrase_salt, wrapped_master_key, wrap_iv)
       VALUES (1, ?, ?, ?, ?)`
    )
    .bind(passphraseHash, passphraseSalt, wrapped, iv)
    .run();

  return masterKey;
}

export async function verifyPassphraseAndUnwrap(
  db: D1Database,
  passphrase: string
): Promise<CryptoKey> {
  const row = await db
    .prepare(
      'SELECT passphrase_hash, passphrase_salt, wrapped_master_key, wrap_iv FROM owner WHERE id = 1'
    )
    .first<{
      passphrase_hash: string;
      passphrase_salt: string;
      wrapped_master_key: string;
      wrap_iv: string;
    }>();
  if (!row) throw new Error('Owner not configured');

  const candidateHash = await hashPassphrase(passphrase, row.passphrase_salt);
  if (candidateHash !== row.passphrase_hash) {
    throw new Error('Invalid passphrase');
  }

  return unwrapMasterKey(row.wrapped_master_key, row.wrap_iv, passphrase, row.passphrase_salt);
}

async function sha256Hex(input: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(input));
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

/** Create a session: persists a hashed session token in D1, raw master key bytes in KV. */
export async function createSession(
  db: D1Database,
  kv: KVNamespace,
  masterKey: CryptoKey
): Promise<string> {
  const token = newId('sess') + '.' + b64encode(crypto.getRandomValues(new Uint8Array(32)));
  const tokenHash = await sha256Hex(token);
  const expiresAt = new Date(Date.now() + SESSION_TTL_SECONDS * 1000).toISOString();

  await db
    .prepare('INSERT INTO sessions (id, token_hash, expires_at) VALUES (?, ?, ?)')
    .bind(newId('sid'), tokenHash, expiresAt)
    .run();

  const raw = await exportRawKey(masterKey);
  await kv.put(`session_key:${tokenHash}`, b64encode(raw), {
    expirationTtl: SESSION_TTL_SECONDS,
  });

  return token;
}

export async function destroySession(db: D1Database, kv: KVNamespace, token: string) {
  const tokenHash = await sha256Hex(token);
  await db.prepare('DELETE FROM sessions WHERE token_hash = ?').bind(tokenHash).run();
  await kv.delete(`session_key:${tokenHash}`);
}

/** Resolve a session token into the master key, validating D1 session + KV cache. */
export async function resolveSession(
  db: D1Database,
  kv: KVNamespace,
  token: string
): Promise<CryptoKey | null> {
  const tokenHash = await sha256Hex(token);
  const session = await db
    .prepare('SELECT expires_at FROM sessions WHERE token_hash = ?')
    .bind(tokenHash)
    .first<{ expires_at: string }>();
  if (!session) return null;
  if (new Date(session.expires_at).getTime() < Date.now()) return null;

  const rawB64 = await kv.get(`session_key:${tokenHash}`);
  if (!rawB64) return null;

  return importRawKey(b64decode(rawB64));
}

export function setSessionCookie(c: Context, token: string) {
  setCookie(c, SESSION_COOKIE, token, {
    httpOnly: true,
    secure: true,
    sameSite: 'Strict',
    path: '/',
    maxAge: SESSION_TTL_SECONDS,
  });
}

export function clearSessionCookie(c: Context) {
  deleteCookie(c, SESSION_COOKIE, { path: '/' });
}

export function getSessionToken(c: Context): string | null {
  return getCookie(c, SESSION_COOKIE) ?? null;
}

/** Hono middleware: attaches masterKey + authenticated flag to context. Does not block. */
export async function authMiddleware(c: Context<AppEnv>, next: () => Promise<void>) {
  const token = getSessionToken(c);
  if (token) {
    const key = await resolveSession(c.env.DB, c.env.KV, token);
    c.set('masterKey', key);
    c.set('authenticated', !!key);
  } else {
    c.set('masterKey', null);
    c.set('authenticated', false);
  }
  await next();
}

/** Hono middleware: 401s if not authenticated. Use on protected routes. */
export async function requireAuth(c: Context<AppEnv>, next: () => Promise<void>) {
  if (!c.get('authenticated')) {
    return c.json({ error: 'AUTH_REQUIRED', message: 'Not authenticated' }, 401);
  }
  await next();
}
