/**
 * Hybrid search — merges lexical + semantic results with reciprocal-rank
 * fusion, and provides the "related" mode (semantic-only, broader net) plus
 * "exact" mode (lexical-only, for exact words/phrases/IDs).
 */

import type { SearchQuery, SearchResponse, SearchResultItem } from '../../shared/types';
import { lexicalSearch } from './lexical';
import { semanticSearch } from './semantic';
import type { Bindings } from '../types';

const RRF_K = 60; // standard reciprocal-rank-fusion constant

function fuse(lexical: SearchResultItem[], semantic: SearchResultItem[], limit: number): SearchResultItem[] {
  const scoreMap = new Map<string, { item: SearchResultItem; score: number; matchTypes: Set<string> }>();

  lexical.forEach((item, rank) => {
    const key = item.messageId || `${item.conversationId}:${item.snippet}`;
    const rrf = 1 / (RRF_K + rank + 1);
    const existing = scoreMap.get(key);
    if (existing) {
      existing.score += rrf;
      existing.matchTypes.add('lexical');
    } else {
      scoreMap.set(key, { item, score: rrf, matchTypes: new Set(['lexical']) });
    }
  });

  semantic.forEach((item, rank) => {
    const key = item.messageId || `${item.conversationId}:${item.snippet}`;
    const rrf = 1 / (RRF_K + rank + 1);
    const existing = scoreMap.get(key);
    if (existing) {
      existing.score += rrf;
      existing.matchTypes.add('semantic');
    } else {
      scoreMap.set(key, { item, score: rrf, matchTypes: new Set(['semantic']) });
    }
  });

  const fused = Array.from(scoreMap.values())
    .map(({ item, score, matchTypes }) => ({
      ...item,
      score,
      matchType: (matchTypes.size > 1 ? 'both' : matchTypes.has('lexical') ? 'lexical' : 'semantic') as SearchResultItem['matchType'],
    }))
    .sort((a, b) => b.score - a.score);

  return fused.slice(0, limit);
}

export async function runSearch(env: Bindings, query: SearchQuery): Promise<SearchResponse> {
  const start = Date.now();
  const limit = query.limit ?? 20;
  const offset = query.offset ?? 0;

  let results: SearchResultItem[] = [];
  let total = 0;

  const safeSemantic = async (n: number) => {
    try {
      return await semanticSearch(env.AI, env.VECTORIZE, env.DB, query.q, query.filters, n);
    } catch (err) {
      // Semantic layer (Workers AI / Vectorize) can be unavailable in local
      // dev without --remote bindings, or transiently fail in prod. Never
      // let that take down lexical search — degrade gracefully instead.
      console.error('semanticSearch failed, degrading to lexical-only:', (err as Error).message);
      return { items: [] as SearchResultItem[] };
    }
  };

  if (query.mode === 'exact') {
    const { items, total: t } = await lexicalSearch(env.DB, query.q, query.filters, limit, offset);
    results = items;
    total = t;
  } else if (query.mode === 'semantic' || query.mode === 'related') {
    const { items } = await safeSemantic(limit);
    results = items;
    total = items.length;
  } else {
    // hybrid: run both, fuse
    const [lex, sem] = await Promise.all([
      lexicalSearch(env.DB, query.q, query.filters, Math.max(limit, 20), 0),
      safeSemantic(Math.max(limit, 20)),
    ]);
    results = fuse(lex.items, sem.items, limit);
    total = Math.max(lex.total, results.length);
  }

  return {
    query,
    total,
    results,
    tookMs: Date.now() - start,
  };
}
