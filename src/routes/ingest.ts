/**
 * Ingest endpoint — the ONLY way conversation data enters THE ARCHIVE from
 * a connected provider account. Called exclusively by the local Sync Agent,
 * authenticated via a scoped, revocable ingest token (never the owner's own
 * session cookie — different trust boundary, different machine).
 */

import { Hono } from 'hono';
import type { AppEnv } from '../types';
import { requireIngestToken } from '../middleware/ingestAuth';
import { ingestConversation } from '../ingestion/pipeline';
import { getAccount } from '../lib/repository';
import type { Conversation } from '../../shared/types';

const ingest = new Hono<AppEnv>();

ingest.use('*', requireIngestToken);

/** Ingest a single normalized conversation (full pipeline: normalize -> validate -> dedupe -> index -> enrich). */
ingest.post('/conversation', async (c) => {
  const accountId = c.get('ingestAccountId');
  const account = await getAccount(c.env.DB, accountId);
  if (!account) return c.json({ error: 'ACCOUNT_NOT_FOUND' }, 404);

  const body = await c.req.json<Partial<Conversation>>().catch(() => null);
  if (!body) return c.json({ error: 'INVALID_JSON' }, 400);

  // Enforce that this token can only ingest data for the account it's scoped to.
  body.accountId = accountId;
  body.provider = account.provider;

  const result = await ingestConversation(c.env, body);
  const status = result.status === 'ERROR' ? 500 : result.status === 'REJECTED' ? 422 : 200;
  return c.json(result, status);
});

/** Bulk ingest — batch of conversations in one call, processed sequentially to respect D1 write limits. */
ingest.post('/conversations/batch', async (c) => {
  const accountId = c.get('ingestAccountId');
  const account = await getAccount(c.env.DB, accountId);
  if (!account) return c.json({ error: 'ACCOUNT_NOT_FOUND' }, 404);

  const body = await c.req.json<{ conversations: Partial<Conversation>[] }>().catch(() => null);
  if (!body?.conversations?.length) return c.json({ error: 'INVALID_REQUEST' }, 400);
  if (body.conversations.length > 25) {
    return c.json({ error: 'BATCH_TOO_LARGE', message: 'Max 25 conversations per batch call' }, 400);
  }

  const results = [];
  for (const conv of body.conversations) {
    conv.accountId = accountId;
    conv.provider = account.provider;
    results.push(await ingestConversation(c.env, conv));
  }

  return c.json({
    results,
    summary: {
      ingested: results.filter((r) => r.status === 'INGESTED').length,
      unchanged: results.filter((r) => r.status === 'UNCHANGED').length,
      rejected: results.filter((r) => r.status === 'REJECTED').length,
      errors: results.filter((r) => r.status === 'ERROR').length,
    },
  });
});

export default ingest;
