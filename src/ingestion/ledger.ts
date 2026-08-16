/**
 * Acquisition ledger. No silent failures: every ingestion-pipeline stage
 * writes an entry here, success or failure, so the user can audit exactly
 * what happened to every conversation, ever.
 */

import type { LedgerEntry, LedgerEventType, LedgerStatus, Provider } from '../../shared/types';
import { newId, nowIso } from '../lib/ids';

export async function writeLedger(
  db: D1Database,
  entry: {
    provider: Provider;
    accountId: string;
    conversationId?: string | null;
    providerConversationId?: string | null;
    eventType: LedgerEventType;
    status: LedgerStatus;
    detail?: string | null;
    contentHash?: string | null;
  }
): Promise<void> {
  await db
    .prepare(
      `INSERT INTO ledger
        (id, timestamp, provider, account_id, conversation_id, provider_conversation_id, event_type, status, detail, content_hash)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .bind(
      newId('ledg'),
      nowIso(),
      entry.provider,
      entry.accountId,
      entry.conversationId ?? null,
      entry.providerConversationId ?? null,
      entry.eventType,
      entry.status,
      entry.detail ?? null,
      entry.contentHash ?? null
    )
    .run();
}

export async function getRecentLedger(db: D1Database, limit = 50): Promise<LedgerEntry[]> {
  const { results } = await db
    .prepare('SELECT * FROM ledger ORDER BY timestamp DESC LIMIT ?')
    .bind(limit)
    .all<any>();
  return results.map(rowToLedgerEntry);
}

export async function getLedgerForConversation(
  db: D1Database,
  conversationId: string
): Promise<LedgerEntry[]> {
  const { results } = await db
    .prepare('SELECT * FROM ledger WHERE conversation_id = ? ORDER BY timestamp ASC')
    .bind(conversationId)
    .all<any>();
  return results.map(rowToLedgerEntry);
}

function rowToLedgerEntry(row: any): LedgerEntry {
  return {
    id: row.id,
    timestamp: row.timestamp,
    provider: row.provider,
    accountId: row.account_id,
    conversationId: row.conversation_id,
    providerConversationId: row.provider_conversation_id,
    eventType: row.event_type,
    status: row.status,
    detail: row.detail,
    contentHash: row.content_hash,
  };
}
