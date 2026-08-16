/**
 * Sync state machine — explicit states, rate-aware, pause on failure.
 *
 * The actual discovery/fetch work happens in the Sync Agent (browser
 * automation lives there, never in the Worker). This module is the
 * server-side bookkeeping half: it creates/updates sync_jobs rows, enforces
 * the state machine's legal transitions, and is what the Sync Agent calls
 * into (via /api/sync/*) to report progress so the whole system — including
 * the UI's Sync Control Center — has one source of truth for "what is
 * happening right now, for every account".
 *
 * States: QUEUED -> RUNNING -> COMPLETED
 *                           -> PAUSED_RATE_LIMIT -> RUNNING (resumed later)
 *                           -> PAUSED_AUTH_REQUIRED -> RUNNING (after re-auth)
 *                           -> PAUSED_USER -> RUNNING (explicit resume)
 *                           -> FAILED
 */

import type { SyncJob, SyncJobState } from '../../shared/types';
import { newId, nowIso } from '../lib/ids';
import { updateAccountState } from '../lib/repository';

const LEGAL_TRANSITIONS: Record<SyncJobState, SyncJobState[]> = {
  QUEUED: ['RUNNING', 'FAILED'],
  RUNNING: ['COMPLETED', 'PAUSED_RATE_LIMIT', 'PAUSED_AUTH_REQUIRED', 'PAUSED_USER', 'FAILED'],
  PAUSED_RATE_LIMIT: ['RUNNING', 'FAILED'],
  PAUSED_AUTH_REQUIRED: ['RUNNING', 'FAILED'],
  PAUSED_USER: ['RUNNING', 'FAILED'],
  COMPLETED: [],
  FAILED: ['QUEUED'],
};

export function canTransition(from: SyncJobState, to: SyncJobState): boolean {
  return LEGAL_TRANSITIONS[from]?.includes(to) ?? false;
}

function rowToSyncJob(row: any): SyncJob {
  return {
    id: row.id,
    accountId: row.account_id,
    provider: row.provider,
    state: row.state,
    startedAt: row.started_at,
    finishedAt: row.finished_at,
    conversationsDiscovered: row.conversations_discovered,
    conversationsFetched: row.conversations_fetched,
    conversationsFailed: row.conversations_failed,
    lastCursor: row.last_cursor,
    errorDetail: row.error_detail,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export async function createSyncJob(db: D1Database, accountId: string, provider: string): Promise<SyncJob> {
  const id = newId('sync');
  const now = nowIso();
  await db
    .prepare(
      `INSERT INTO sync_jobs (id, account_id, provider, state, created_at, updated_at)
       VALUES (?, ?, ?, 'QUEUED', ?, ?)`
    )
    .bind(id, accountId, provider, now, now)
    .run();
  return {
    id,
    accountId,
    provider: provider as SyncJob['provider'],
    state: 'QUEUED',
    startedAt: null,
    finishedAt: null,
    conversationsDiscovered: 0,
    conversationsFetched: 0,
    conversationsFailed: 0,
    lastCursor: null,
    errorDetail: null,
    createdAt: now,
    updatedAt: now,
  };
}

export async function getSyncJob(db: D1Database, id: string): Promise<SyncJob | null> {
  const row = await db.prepare('SELECT * FROM sync_jobs WHERE id = ?').bind(id).first<any>();
  return row ? rowToSyncJob(row) : null;
}

export async function listSyncJobsForAccount(db: D1Database, accountId: string, limit = 20): Promise<SyncJob[]> {
  const { results } = await db
    .prepare('SELECT * FROM sync_jobs WHERE account_id = ? ORDER BY created_at DESC LIMIT ?')
    .bind(accountId, limit)
    .all<any>();
  return results.map(rowToSyncJob);
}

export async function listActiveSyncJobs(db: D1Database): Promise<SyncJob[]> {
  const { results } = await db
    .prepare(
      `SELECT * FROM sync_jobs WHERE state IN ('QUEUED','RUNNING','PAUSED_RATE_LIMIT','PAUSED_AUTH_REQUIRED','PAUSED_USER')
       ORDER BY updated_at DESC`
    )
    .all<any>();
  return results.map(rowToSyncJob);
}

export interface TransitionInput {
  toState: SyncJobState;
  conversationsDiscovered?: number;
  conversationsFetched?: number;
  conversationsFailed?: number;
  lastCursor?: string | null;
  errorDetail?: string | null;
}

export async function transitionSyncJob(
  db: D1Database,
  jobId: string,
  input: TransitionInput
): Promise<{ ok: true; job: SyncJob } | { ok: false; error: string }> {
  const job = await getSyncJob(db, jobId);
  if (!job) return { ok: false, error: 'SYNC_JOB_NOT_FOUND' };

  if (!canTransition(job.state, input.toState)) {
    return { ok: false, error: `Illegal transition ${job.state} -> ${input.toState}` };
  }

  const now = nowIso();
  const sets: string[] = ['state = ?', 'updated_at = ?'];
  const params: unknown[] = [input.toState, now];

  if (input.toState === 'RUNNING' && !job.startedAt) {
    sets.push('started_at = ?');
    params.push(now);
  }
  if (['COMPLETED', 'FAILED'].includes(input.toState)) {
    sets.push('finished_at = ?');
    params.push(now);
  }
  if (input.conversationsDiscovered !== undefined) {
    sets.push('conversations_discovered = ?');
    params.push(input.conversationsDiscovered);
  }
  if (input.conversationsFetched !== undefined) {
    sets.push('conversations_fetched = ?');
    params.push(input.conversationsFetched);
  }
  if (input.conversationsFailed !== undefined) {
    sets.push('conversations_failed = ?');
    params.push(input.conversationsFailed);
  }
  if (input.lastCursor !== undefined) {
    sets.push('last_cursor = ?');
    params.push(input.lastCursor);
  }
  if (input.errorDetail !== undefined) {
    sets.push('error_detail = ?');
    params.push(input.errorDetail);
  }

  params.push(jobId);
  await db.prepare(`UPDATE sync_jobs SET ${sets.join(', ')} WHERE id = ?`).bind(...params).run();

  // Mirror the job state onto the account's connection state so the
  // dashboard / connected-accounts view reflects reality without a join.
  const accountStateMap: Partial<Record<SyncJobState, string>> = {
    RUNNING: 'SYNCING',
    COMPLETED: 'SYNCED',
    PAUSED_RATE_LIMIT: 'RATE_LIMITED',
    PAUSED_AUTH_REQUIRED: 'AUTH_REQUIRED',
    PAUSED_USER: 'PAUSED',
    FAILED: 'ERROR',
  };
  const mirroredState = accountStateMap[input.toState];
  if (mirroredState) {
    await updateAccountState(db, job.accountId, {
      connectionState: mirroredState as any,
      lastAttempt: now,
      ...(input.toState === 'COMPLETED' ? { lastSync: now } : {}),
      ...(input.errorDetail ? { lastError: input.errorDetail } : {}),
    });
  }

  const updated = await getSyncJob(db, jobId);
  return { ok: true, job: updated! };
}
