/**
 * Semantic search — embeddings via Workers AI + Vectorize kNN.
 */

import type { Ai, VectorizeIndex } from '@cloudflare/workers-types';
import type { SearchFilters, SearchResultItem } from '../../shared/types';
import { getAccount } from '../lib/repository';

const EMBEDDING_MODEL = '@cf/baai/bge-base-en-v1.5';

export async function semanticSearch(
  ai: Ai,
  vectorize: VectorizeIndex,
  db: D1Database,
  query: string,
  filters: SearchFilters | undefined,
  limit: number
): Promise<{ items: SearchResultItem[] }> {
  if (!query.trim()) return { items: [] };

  const embedResult = (await ai.run(EMBEDDING_MODEL, { text: [query] })) as { data: number[][] };
  const vector = embedResult.data[0];
  if (!vector) return { items: [] };

  const vectorizeFilter: Record<string, unknown> = {};
  if (filters?.providers?.length === 1) vectorizeFilter.provider = filters.providers[0];
  if (filters?.accountIds?.length === 1) vectorizeFilter.accountId = filters.accountIds[0];

  const matches = await vectorize.query(vector, {
    topK: Math.min(limit * 3, 60), // over-fetch, then filter/re-rank client-side for multi-value filters
    returnMetadata: 'all',
    filter: Object.keys(vectorizeFilter).length ? vectorizeFilter : undefined,
  });

  const accountLabelCache = new Map<string, string>();
  const items: SearchResultItem[] = [];

  for (const match of matches.matches) {
    const meta = match.metadata as Record<string, any>;
    const provider = meta?.provider;
    const accountId = meta?.accountId;
    const conversationId = meta?.conversationId;
    const messageId = meta?.messageId || null;
    if (!conversationId) continue;

    if (filters?.providers?.length && !filters.providers.includes(provider)) continue;
    if (filters?.accountIds?.length && !filters.accountIds.includes(accountId)) continue;

    // Look up message content + timestamp + conversation title for the snippet.
    let msgRow: any = null;
    if (messageId) {
      msgRow = await db
        .prepare('SELECT content, timestamp, role FROM messages WHERE id = ?')
        .bind(messageId)
        .first<any>();
    }
    const convRow = await db
      .prepare('SELECT title, provider_conversation_id FROM conversations WHERE id = ?')
      .bind(conversationId)
      .first<any>();
    if (!convRow) continue;

    let label = accountLabelCache.get(accountId);
    if (label === undefined) {
      const acct = await getAccount(db, accountId);
      label = acct?.label ?? accountId;
      accountLabelCache.set(accountId, label);
    }

    const content: string = msgRow?.content ?? '';
    const snippet = content.length > 240 ? content.slice(0, 237) + '...' : content;

    items.push({
      messageId: messageId ?? '',
      conversationId,
      provider,
      accountId,
      accountLabel: label,
      title: convRow.title,
      snippet,
      role: msgRow?.role ?? 'assistant',
      timestamp: msgRow?.timestamp ?? '',
      score: match.score ?? 0,
      matchType: 'semantic',
      provenance: {
        provider,
        accountId,
        accountLabel: label,
        conversationId,
        providerConversationId: convRow.provider_conversation_id,
        messageId,
        timestamp: msgRow?.timestamp ?? '',
        providerUrl: null,
      },
    });

    if (items.length >= limit) break;
  }

  return { items };
}
