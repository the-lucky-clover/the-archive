import { Hono } from 'hono';
import type { AppEnv } from '../types';
import { requireIngestToken } from '../middleware/ingestAuth';
import {
  createSyncJob,
  getSyncJob,
  listSyncJobsForAccount,
  listActiveSyncJobs,
  transitionSyncJob,
} from '../ingestion/sync-state-machine';
import { getAccount, updateAccountState } from '../lib/repository';
import { getLedgerForConversation, getRecentLedger } from '../ingestion/ledger';

const sync = new Hono<AppEnv>();

// -- Owner-facing (session-authenticated) read endpoints --------------------

sync.get('/jobs', async (c) => {
  const jobs = await listActiveSyncJobs(c.env.DB);
  return c.json({ jobs });
});

sync.get('/jobs/account/:accountId', async (c) => {
  const jobs = await listSyncJobsForAccount(c.env.DB, c.req.param('accountId'));
  return c.json({ jobs });
});

sync.get('/ledger', async (c) => {
  const limit = Number(c.req.query('limit') ?? '50');
  const entries = await getRecentLedger(c.env.DB, limit);
  return c.json({ entries });
});

sync.get('/ledger/conversation/:conversationId', async (c) => {
  const entries = await getLedgerForConversation(c.env.DB, c.req.param('conversationId'));
  return c.json({ entries });
});

/** Human-in-the-loop takeover: owner pauses an active sync from the UI. */
sync.post('/jobs/:id/pause', async (c) => {
  const result = await transitionSyncJob(c.env.DB, c.req.param('id'), { toState: 'PAUSED_USER' });
  if (!result.ok) return c.json({ error: result.error }, 400);
  return c.json({ job: result.job });
});

sync.post('/jobs/:id/resume', async (c) => {
  const result = await transitionSyncJob(c.env.DB, c.req.param('id'), { toState: 'RUNNING' });
  if (!result.ok) return c.json({ error: result.error }, 400);
  return c.json({ job: result.job });
});

// -- Sync-Agent-facing (ingest-token-authenticated) write endpoints --------

const agentSync = new Hono<AppEnv>();
agentSync.use('*', requireIngestToken);

agentSync.post('/jobs', async (c) => {
  const accountId = c.get('ingestAccountId');
  const account = await getAccount(c.env.DB, accountId);
  if (!account) return c.json({ error: 'ACCOUNT_NOT_FOUND' }, 404);
  const job = await createSyncJob(c.env.DB, accountId, account.provider);
  return c.json({ job });
});

agentSync.post('/jobs/:id/transition', async (c) => {
  const body = await c.req
    .json<{
      toState: 'RUNNING' | 'COMPLETED' | 'PAUSED_RATE_LIMIT' | 'PAUSED_AUTH_REQUIRED' | 'FAILED';
      conversationsDiscovered?: number;
      conversationsFetched?: number;
      conversationsFailed?: number;
      lastCursor?: string | null;
      errorDetail?: string | null;
    }>()
    .catch(() => null);
  if (!body?.toState) return c.json({ error: 'INVALID_REQUEST' }, 400);

  const job = await getSyncJob(c.env.DB, c.req.param('id'));
  if (!job) return c.json({ error: 'NOT_FOUND' }, 404);
  if (job.accountId !== c.get('ingestAccountId')) {
    return c.json({ error: 'FORBIDDEN', message: 'Token not scoped to this sync job' }, 403);
  }

  const result = await transitionSyncJob(c.env.DB, job.id, body);
  if (!result.ok) return c.json({ error: result.error }, 400);
  return c.json({ job: result.job });
});

export { agentSync };
export default sync;
