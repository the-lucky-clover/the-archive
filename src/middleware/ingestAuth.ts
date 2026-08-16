/**
 * Ingest token middleware — authenticates the local Sync Agent (a different
 * trust boundary than the owner's browser session cookie). Tokens are
 * generated via the pairing flow (routes/accounts.ts) and scoped to exactly
 * one account. Revoked instantly on disconnect.
 */

import type { Context } from 'hono';
import type { AppEnv } from '../types';

export async function requireIngestToken(c: Context<AppEnv>, next: () => Promise<void>) {
  const authHeader = c.req.header('Authorization') || '';
  const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7) : null;
  if (!token) {
    return c.json({ error: 'INGEST_TOKEN_REQUIRED' }, 401);
  }
  const accountId = await c.env.KV.get(`ingest_token:${token}`);
  if (!accountId) {
    return c.json({ error: 'INVALID_OR_REVOKED_TOKEN' }, 401);
  }
  c.set('ingestAccountId', accountId);
  await next();
}
