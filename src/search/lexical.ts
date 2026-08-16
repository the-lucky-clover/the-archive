/**
 * Lexical search — exact words, phrases, and IDs via SQLite FTS5.
 */

import type { SearchFilters, SearchResultItem } from '../../shared/types';
import { getAccount } from '../lib/repository';

function sanitizeFtsQuery(q: string): string {
  // Support quoted phrases and bare terms; escape stray double quotes.
  const trimmed = q.trim();
  if (!trimmed) return '';
  // If the user already wrote a phrase query, pass through with quotes balanced.
  const quoteCount = (trimmed.match(/"/g) || []).length;
  if (quoteCount % 2 !== 0) return `"${trimmed.replace(/"/g, '')}"`;
  return trimmed;
}

export async function lexicalSearch(
  db: D1Database,
  query: string,
  filters: SearchFilters | undefined,
  limit: number,
  offset: number
): Promise<{ items: SearchResultItem[]; total: number }> {
  const ftsQuery = sanitizeFtsQuery(query);
  if (!ftsQuery) return { items: [], total: 0 };

  const conds: string[] = ['messages_fts MATCH ?'];
  const params: unknown[] = [ftsQuery];

  if (filters?.providers?.length) {
    conds.push(`c.provider IN (${filters.providers.map(() => '?').join(',')})`);
    params.push(...filters.providers);
  }
  if (filters?.accountIds?.length) {
    conds.push(`c.account_id IN (${filters.accountIds.map(() => '?').join(',')})`);
    params.push(...filters.accountIds);
  }
  if (filters?.dateFrom) {
    conds.push('m.timestamp >= ?');
    params.push(filters.dateFrom);
  }
  if (filters?.dateTo) {
    conds.push('m.timestamp <= ?');
    params.push(filters.dateTo);
  }
  if (filters?.roles?.length) {
    conds.push(`m.role IN (${filters.roles.map(() => '?').join(',')})`);
    params.push(...filters.roles);
  }

  const whereClause = conds.join(' AND ');

  const sql = `
    SELECT
      m.id as message_id,
      m.conversation_id,
      m.role,
      m.timestamp,
      c.provider,
      c.account_id,
      c.title,
      c.provider_conversation_id,
      snippet(messages_fts, 2, '<mark>', '</mark>', '…', 20) as snippet,
      bm25(messages_fts) as rank
    FROM messages_fts
    JOIN messages m ON m.id = messages_fts.message_id
    JOIN conversations c ON c.id = m.conversation_id
    WHERE ${whereClause}
    ORDER BY rank
    LIMIT ? OFFSET ?
  `;

  const { results } = await db.prepare(sql).bind(...params, limit, offset).all<any>();

  const countSql = `
    SELECT COUNT(*) as cnt
    FROM messages_fts
    JOIN messages m ON m.id = messages_fts.message_id
    JOIN conversations c ON c.id = m.conversation_id
    WHERE ${whereClause}
  `;
  const countRow = await db.prepare(countSql).bind(...params).first<{ cnt: number }>();

  const accountLabelCache = new Map<string, string>();
  const items: SearchResultItem[] = [];
  for (const row of results) {
    let label = accountLabelCache.get(row.account_id);
    if (label === undefined) {
      const acct = await getAccount(db, row.account_id);
      label = acct?.label ?? row.account_id;
      accountLabelCache.set(row.account_id, label);
    }
    items.push({
      messageId: row.message_id,
      conversationId: row.conversation_id,
      provider: row.provider,
      accountId: row.account_id,
      accountLabel: label,
      title: row.title,
      snippet: row.snippet,
      role: row.role,
      timestamp: row.timestamp,
      // bm25() in SQLite returns lower-is-better; invert to a 0..1-ish score
      score: 1 / (1 + Math.max(0, row.rank)),
      matchType: 'lexical',
      provenance: {
        provider: row.provider,
        accountId: row.account_id,
        accountLabel: label,
        conversationId: row.conversation_id,
        providerConversationId: row.provider_conversation_id,
        messageId: row.message_id,
        timestamp: row.timestamp,
        providerUrl: null,
      },
    });
  }

  return { items, total: countRow?.cnt ?? 0 };
}
