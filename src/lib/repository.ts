/**
 * Repository layer — all D1 reads/writes for conversations, messages,
 * attachments, accounts, collections. Keeps SQL out of route handlers.
 */

import type {
  Account,
  Conversation,
  ConnectionState,
  Message,
  Provider,
  Collection,
} from '../../shared/types';
import { newId, nowIso } from './ids';

// ---------------------------------------------------------------------------
// Conversations + Messages
// ---------------------------------------------------------------------------

export async function upsertConversation(
  db: D1Database,
  conv: Conversation,
  contentHash: string
): Promise<void> {
  await db
    .prepare(
      `INSERT INTO conversations
        (id, provider, account_id, provider_conversation_id, title, created_at, updated_at,
         participants, urls, topics, source_metadata, original_provider_data, content_hash, message_count)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(provider, account_id, provider_conversation_id) DO UPDATE SET
         title = excluded.title,
         updated_at = excluded.updated_at,
         participants = excluded.participants,
         urls = excluded.urls,
         topics = excluded.topics,
         source_metadata = excluded.source_metadata,
         original_provider_data = excluded.original_provider_data,
         content_hash = excluded.content_hash,
         message_count = excluded.message_count`
    )
    .bind(
      conv.id,
      conv.provider,
      conv.accountId,
      conv.providerConversationId,
      conv.title,
      conv.createdAt,
      conv.updatedAt,
      JSON.stringify(conv.participants),
      JSON.stringify(conv.urls),
      JSON.stringify(conv.topics),
      JSON.stringify(conv.sourceMetadata),
      JSON.stringify(conv.originalProviderData ?? null),
      contentHash,
      conv.messages.length
    )
    .run();
}

export async function replaceMessages(db: D1Database, conversationId: string, messages: Message[]): Promise<void> {
  await db.prepare('DELETE FROM messages WHERE conversation_id = ?').bind(conversationId).run();
  const stmts = messages.map((m, seq) =>
    db
      .prepare(
        `INSERT INTO messages (id, conversation_id, role, content, timestamp, seq, citations, metadata, content_hash)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .bind(
        m.id,
        conversationId,
        m.role,
        m.content,
        m.timestamp,
        seq,
        JSON.stringify(m.citations ?? []),
        JSON.stringify(m.metadata ?? {}),
        '' // filled by caller if needed; hash is per-conversation for now
      )
  );
  if (stmts.length > 0) await db.batch(stmts);
}

export async function insertAttachments(db: D1Database, conv: Conversation): Promise<void> {
  const stmts: D1PreparedStatement[] = [];
  for (const msg of conv.messages) {
    for (const att of msg.attachments ?? []) {
      stmts.push(
        db
          .prepare(
            `INSERT INTO attachments (id, conversation_id, message_id, filename, mime_type, size, storage_key, source_url)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
          )
          .bind(att.id, conv.id, msg.id, att.filename, att.mimeType, att.size, att.storageKey, att.sourceUrl)
      );
    }
  }
  if (stmts.length > 0) await db.batch(stmts);
}

export interface ConversationRow {
  id: string;
  provider: Provider;
  account_id: string;
  provider_conversation_id: string;
  title: string;
  created_at: string;
  updated_at: string;
  participants: string;
  urls: string;
  topics: string;
  source_metadata: string;
  original_provider_data: string | null;
  content_hash: string;
  message_count: number;
  ingested_at: string;
}

export function rowToConversation(row: ConversationRow, messages: Message[] = []): Conversation {
  return {
    id: row.id,
    provider: row.provider,
    accountId: row.account_id,
    providerConversationId: row.provider_conversation_id,
    title: row.title,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    participants: JSON.parse(row.participants || '[]'),
    messages,
    files: [],
    urls: JSON.parse(row.urls || '[]'),
    topics: JSON.parse(row.topics || '[]'),
    embeddings: [],
    sourceMetadata: JSON.parse(row.source_metadata || '{}'),
    originalProviderData: row.original_provider_data ? JSON.parse(row.original_provider_data) : null,
  };
}

export async function getConversationById(db: D1Database, id: string): Promise<Conversation | null> {
  const row = await db.prepare('SELECT * FROM conversations WHERE id = ?').bind(id).first<ConversationRow>();
  if (!row) return null;
  const { results } = await db
    .prepare('SELECT * FROM messages WHERE conversation_id = ? ORDER BY seq ASC')
    .bind(id)
    .all<any>();
  const messages: Message[] = results.map(rowToMessage);
  return rowToConversation(row, messages);
}

function rowToMessage(row: any): Message {
  return {
    id: row.id,
    role: row.role,
    content: row.content,
    timestamp: row.timestamp,
    attachments: [],
    citations: JSON.parse(row.citations || '[]'),
    metadata: JSON.parse(row.metadata || '{}'),
  };
}

export interface ListConversationsFilters {
  providers?: Provider[];
  accountIds?: string[];
  dateFrom?: string;
  dateTo?: string;
  collectionId?: string;
  limit?: number;
  offset?: number;
}

export async function listConversations(
  db: D1Database,
  filters: ListConversationsFilters
): Promise<{ rows: ConversationRow[]; total: number }> {
  const conds: string[] = [];
  const params: unknown[] = [];

  if (filters.providers?.length) {
    conds.push(`c.provider IN (${filters.providers.map(() => '?').join(',')})`);
    params.push(...filters.providers);
  }
  if (filters.accountIds?.length) {
    conds.push(`c.account_id IN (${filters.accountIds.map(() => '?').join(',')})`);
    params.push(...filters.accountIds);
  }
  if (filters.dateFrom) {
    conds.push('c.updated_at >= ?');
    params.push(filters.dateFrom);
  }
  if (filters.dateTo) {
    conds.push('c.updated_at <= ?');
    params.push(filters.dateTo);
  }
  let joinClause = '';
  if (filters.collectionId) {
    joinClause = 'JOIN collection_items ci ON ci.conversation_id = c.id';
    conds.push('ci.collection_id = ?');
    params.push(filters.collectionId);
  }

  const whereClause = conds.length ? `WHERE ${conds.join(' AND ')}` : '';
  const limit = filters.limit ?? 50;
  const offset = filters.offset ?? 0;

  const countRow = await db
    .prepare(`SELECT COUNT(*) as cnt FROM conversations c ${joinClause} ${whereClause}`)
    .bind(...params)
    .first<{ cnt: number }>();

  const { results } = await db
    .prepare(
      `SELECT c.* FROM conversations c ${joinClause} ${whereClause} ORDER BY c.updated_at DESC LIMIT ? OFFSET ?`
    )
    .bind(...params, limit, offset)
    .all<ConversationRow>();

  return { rows: results, total: countRow?.cnt ?? 0 };
}

export async function deleteConversation(db: D1Database, id: string): Promise<void> {
  await db.prepare('DELETE FROM conversations WHERE id = ?').bind(id).run();
}

// ---------------------------------------------------------------------------
// Accounts
// ---------------------------------------------------------------------------

export interface AccountRow {
  id: string;
  provider: Provider;
  label: string;
  connection_state: ConnectionState;
  last_sync: string | null;
  last_attempt: string | null;
  credentials_ciphertext: string | null;
  credentials_iv: string | null;
  credentials_key_version: number | null;
  credentials_alg: string | null;
  provider_identity_label: string | null;
  last_error: string | null;
  retry_after: string | null;
  created_at: string;
  updated_at: string;
}

export function rowToAccount(row: AccountRow): Account {
  return {
    id: row.id,
    provider: row.provider,
    label: row.label,
    connectionState: row.connection_state,
    lastSync: row.last_sync,
    lastAttempt: row.last_attempt,
    credentials:
      row.credentials_ciphertext && row.credentials_iv
        ? {
            ciphertext: row.credentials_ciphertext,
            iv: row.credentials_iv,
            keyVersion: row.credentials_key_version ?? 1,
            alg: row.credentials_alg ?? 'AES-GCM-256',
          }
        : null,
    providerIdentityLabel: row.provider_identity_label,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    lastError: row.last_error,
    retryAfter: row.retry_after,
  };
}

export async function createAccount(
  db: D1Database,
  provider: Provider,
  label: string
): Promise<Account> {
  const id = newId('acct');
  const now = nowIso();
  await db
    .prepare(
      `INSERT INTO accounts (id, provider, label, connection_state, created_at, updated_at)
       VALUES (?, ?, ?, 'NOT_CONNECTED', ?, ?)`
    )
    .bind(id, provider, label, now, now)
    .run();
  return {
    id,
    provider,
    label,
    connectionState: 'NOT_CONNECTED',
    lastSync: null,
    lastAttempt: null,
    credentials: null,
    providerIdentityLabel: null,
    createdAt: now,
    updatedAt: now,
    lastError: null,
    retryAfter: null,
  };
}

/**
 * Get-or-create a synthetic "Shared Links" account for a provider. Used as
 * the owning account for conversations reconstructed from public share URLs
 * (no authenticated identity acquired them, but provenance still requires
 * an accountId — this makes that explicit and visible in the UI rather than
 * silently attaching share imports to a real connected account).
 */
export async function getOrCreateSharedLinkAccount(db: D1Database, provider: Provider): Promise<Account> {
  const label = 'Shared Links';
  const existing = await db
    .prepare("SELECT * FROM accounts WHERE provider = ? AND label = ? AND provider_identity_label = 'synthetic:shared-link'")
    .bind(provider, label)
    .first<AccountRow>();
  if (existing) return rowToAccount(existing);

  const id = newId('acct');
  const now = nowIso();
  await db
    .prepare(
      `INSERT INTO accounts (id, provider, label, connection_state, provider_identity_label, created_at, updated_at)
       VALUES (?, ?, ?, 'SYNCED', 'synthetic:shared-link', ?, ?)`
    )
    .bind(id, provider, label, now, now)
    .run();
  return {
    id,
    provider,
    label,
    connectionState: 'SYNCED',
    lastSync: now,
    lastAttempt: null,
    credentials: null,
    providerIdentityLabel: 'synthetic:shared-link',
    createdAt: now,
    updatedAt: now,
    lastError: null,
    retryAfter: null,
  };
}

export async function listAccounts(db: D1Database): Promise<Account[]> {
  const { results } = await db.prepare('SELECT * FROM accounts ORDER BY created_at ASC').all<AccountRow>();
  return results.map(rowToAccount);
}

export async function getAccount(db: D1Database, id: string): Promise<Account | null> {
  const row = await db.prepare('SELECT * FROM accounts WHERE id = ?').bind(id).first<AccountRow>();
  return row ? rowToAccount(row) : null;
}

export async function updateAccountState(
  db: D1Database,
  id: string,
  fields: Partial<{
    connectionState: ConnectionState;
    lastSync: string | null;
    lastAttempt: string | null;
    lastError: string | null;
    retryAfter: string | null;
    providerIdentityLabel: string | null;
    label: string;
  }>
): Promise<void> {
  const sets: string[] = [];
  const params: unknown[] = [];
  const map: Record<string, unknown> = {
    connection_state: fields.connectionState,
    last_sync: fields.lastSync,
    last_attempt: fields.lastAttempt,
    last_error: fields.lastError,
    retry_after: fields.retryAfter,
    provider_identity_label: fields.providerIdentityLabel,
    label: fields.label,
  };
  for (const [col, val] of Object.entries(map)) {
    if (val !== undefined) {
      sets.push(`${col} = ?`);
      params.push(val);
    }
  }
  if (sets.length === 0) return;
  sets.push('updated_at = ?');
  params.push(nowIso());
  params.push(id);
  await db.prepare(`UPDATE accounts SET ${sets.join(', ')} WHERE id = ?`).bind(...params).run();
}

export async function setAccountCredentials(
  db: D1Database,
  id: string,
  cred: { ciphertext: string; iv: string; keyVersion: number; alg: string } | null
): Promise<void> {
  await db
    .prepare(
      `UPDATE accounts SET credentials_ciphertext = ?, credentials_iv = ?, credentials_key_version = ?, credentials_alg = ?, updated_at = ? WHERE id = ?`
    )
    .bind(cred?.ciphertext ?? null, cred?.iv ?? null, cred?.keyVersion ?? null, cred?.alg ?? null, nowIso(), id)
    .run();
}

export async function deleteAccount(db: D1Database, id: string): Promise<void> {
  await db.prepare('DELETE FROM accounts WHERE id = ?').bind(id).run();
}

// ---------------------------------------------------------------------------
// Collections
// ---------------------------------------------------------------------------

export async function createCollection(db: D1Database, name: string, description: string | null): Promise<Collection> {
  const id = newId('coll');
  const now = nowIso();
  await db
    .prepare('INSERT INTO collections (id, name, description, created_at, updated_at) VALUES (?, ?, ?, ?, ?)')
    .bind(id, name, description, now, now)
    .run();
  return { id, name, description, createdAt: now, updatedAt: now, itemCount: 0 };
}

export async function listCollections(db: D1Database): Promise<Collection[]> {
  const { results } = await db
    .prepare(
      `SELECT c.*, (SELECT COUNT(*) FROM collection_items ci WHERE ci.collection_id = c.id) as item_count
       FROM collections c ORDER BY c.created_at DESC`
    )
    .all<any>();
  return results.map((r: any) => ({
    id: r.id,
    name: r.name,
    description: r.description,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
    itemCount: r.item_count,
  }));
}

export async function addToCollection(
  db: D1Database,
  collectionId: string,
  conversationId: string,
  messageId: string | null,
  note: string | null
): Promise<void> {
  await db
    .prepare(
      `INSERT OR IGNORE INTO collection_items (id, collection_id, conversation_id, message_id, note)
       VALUES (?, ?, ?, ?, ?)`
    )
    .bind(newId('citem'), collectionId, conversationId, messageId, note)
    .run();
}

export async function removeFromCollection(db: D1Database, itemId: string): Promise<void> {
  await db.prepare('DELETE FROM collection_items WHERE id = ?').bind(itemId).run();
}

export async function deleteCollection(db: D1Database, id: string): Promise<void> {
  await db.prepare('DELETE FROM collections WHERE id = ?').bind(id).run();
}
