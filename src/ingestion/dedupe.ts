/**
 * Deduplicate stage.
 * Primary key for identity: (provider, accountId, providerConversationId) —
 * enforced at the DB level via a UNIQUE constraint. This stage additionally
 * computes a content hash so we can detect whether an "existing" conversation
 * actually changed (incremental sync) vs. is byte-identical (skip re-index).
 */

import type { Conversation } from '../../shared/types';
import { sha256Hex } from '../lib/crypto';

export async function computeConversationHash(conv: Conversation): Promise<string> {
  const material = conv.messages.map((m) => `${m.role}:${m.timestamp}:${m.content}`).join('\n');
  return sha256Hex(`${conv.title}\n${material}`);
}

export interface ExistingConversationRow {
  id: string;
  content_hash: string;
  message_count: number;
}

export async function findExisting(
  db: D1Database,
  conv: Conversation
): Promise<ExistingConversationRow | null> {
  const row = await db
    .prepare(
      `SELECT id, content_hash, message_count FROM conversations
       WHERE provider = ? AND account_id = ? AND provider_conversation_id = ?`
    )
    .bind(conv.provider, conv.accountId, conv.providerConversationId)
    .first<ExistingConversationRow>();
  return row ?? null;
}

export type DedupeDecision = 'NEW' | 'UNCHANGED' | 'UPDATED';

export async function decideDedupe(
  db: D1Database,
  conv: Conversation,
  newHash: string
): Promise<{ decision: DedupeDecision; existing: ExistingConversationRow | null }> {
  const existing = await findExisting(db, conv);
  if (!existing) return { decision: 'NEW', existing: null };
  if (existing.content_hash === newHash) return { decision: 'UNCHANGED', existing };
  return { decision: 'UPDATED', existing };
}
