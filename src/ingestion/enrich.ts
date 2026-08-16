/**
 * Enrich stage — embeddings for semantic search, powered by Workers AI
 * (free tier: @cf/baai/bge-base-en-v1.5, 768-dim) and stored in Vectorize.
 * Also does lightweight topic/keyword extraction so `topics` is populated
 * without needing an external LLM call.
 */

import type { Ai, VectorizeIndex } from '@cloudflare/workers-types';
import type { Conversation } from '../../shared/types';
import { newId } from '../lib/ids';

const EMBEDDING_MODEL = '@cf/baai/bge-base-en-v1.5';
const CHUNK_CHAR_LIMIT = 1500; // keep chunks well under model's token window
const MAX_CHUNKS_PER_CONVERSATION = 40; // free-tier cost guard

export interface EmbeddingChunk {
  id: string;
  conversationId: string;
  messageId: string | null;
  chunkIndex: number;
  text: string;
}

/** Break a conversation's messages into overlapping-free text chunks for embedding. */
export function chunkConversation(conv: Conversation): EmbeddingChunk[] {
  const chunks: EmbeddingChunk[] = [];
  let idx = 0;
  for (const msg of conv.messages) {
    if (!msg.content.trim()) continue;
    const text = msg.content;
    if (text.length <= CHUNK_CHAR_LIMIT) {
      chunks.push({ id: newId('emb'), conversationId: conv.id, messageId: msg.id, chunkIndex: idx++, text });
    } else {
      for (let i = 0; i < text.length; i += CHUNK_CHAR_LIMIT) {
        chunks.push({
          id: newId('emb'),
          conversationId: conv.id,
          messageId: msg.id,
          chunkIndex: idx++,
          text: text.slice(i, i + CHUNK_CHAR_LIMIT),
        });
      }
    }
    if (chunks.length >= MAX_CHUNKS_PER_CONVERSATION) break;
  }
  return chunks.slice(0, MAX_CHUNKS_PER_CONVERSATION);
}

/** Run embeddings through Workers AI and upsert into Vectorize. Returns embedding ids. */
export async function embedAndIndex(
  ai: Ai,
  vectorize: VectorizeIndex,
  db: D1Database,
  chunks: EmbeddingChunk[],
  conv: Conversation
): Promise<string[]> {
  if (chunks.length === 0) return [];
  const texts = chunks.map((c) => c.text);

  // Workers AI batches embedding requests; free tier caps batch size, so we
  // page through in groups of 20 to stay well within limits.
  const BATCH = 20;
  const ids: string[] = [];
  for (let i = 0; i < chunks.length; i += BATCH) {
    const batchChunks = chunks.slice(i, i + BATCH);
    const batchTexts = texts.slice(i, i + BATCH);

    let embeddings: number[][];
    try {
      const result = (await ai.run(EMBEDDING_MODEL, { text: batchTexts })) as {
        data: number[][];
      };
      embeddings = result.data;
    } catch (err) {
      // Enrichment failure must never break ingestion — the conversation is
      // still fully searchable via lexical (FTS5) search; enrichment can be
      // retried later. Caller logs this to the ledger.
      throw new EnrichmentError(`Workers AI embedding failed: ${(err as Error).message}`);
    }

    const vectors = batchChunks.map((chunk, j) => ({
      id: chunk.id,
      values: embeddings[j],
      metadata: {
        conversationId: conv.id,
        messageId: chunk.messageId ?? '',
        provider: conv.provider,
        accountId: conv.accountId,
        chunkIndex: chunk.chunkIndex,
      },
    }));

    await vectorize.upsert(vectors);

    const stmts = batchChunks.map((chunk, j) =>
      db
        .prepare(
          `INSERT INTO embeddings (id, conversation_id, message_id, chunk_index, chunk_text, model)
           VALUES (?, ?, ?, ?, ?, ?)`
        )
        .bind(chunk.id, chunk.conversationId, chunk.messageId, chunk.chunkIndex, chunk.text, EMBEDDING_MODEL)
    );
    await db.batch(stmts);

    ids.push(...batchChunks.map((c) => c.id));
  }

  return ids;
}

export class EnrichmentError extends Error {}

const STOPWORDS = new Set(
  'the a an and or but if then else for of to in on at by with from as is are was were be been being this that these those it its i you he she they we my your his her their our not no do does did can could will would should may might must have has had'
    .split(' ')
);

/** Cheap keyword/topic extraction: top frequent significant words, no external LLM needed. */
export function extractTopics(conv: Conversation, limit = 8): string[] {
  const freq = new Map<string, number>();
  for (const msg of conv.messages) {
    const words = msg.content
      .toLowerCase()
      .replace(/[^a-z0-9\s-]/g, ' ')
      .split(/\s+/)
      .filter((w) => w.length > 3 && !STOPWORDS.has(w));
    for (const w of words) freq.set(w, (freq.get(w) ?? 0) + 1);
  }
  return Array.from(freq.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, limit)
    .map(([w]) => w);
}

/** Extract bare URLs mentioned in the conversation for the `urls` field. */
export function extractUrls(conv: Conversation): string[] {
  const urlRe = /https?:\/\/[^\s)\]}"'>]+/g;
  const found = new Set<string>();
  for (const msg of conv.messages) {
    const matches = msg.content.match(urlRe);
    matches?.forEach((u) => found.add(u.replace(/[.,;:!?]+$/, '')));
  }
  return Array.from(found).slice(0, 50);
}
