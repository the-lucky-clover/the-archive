/**
 * Ingestion pipeline orchestrator.
 * normalize -> validate -> deduplicate -> index -> enrich, with a ledger
 * entry written at every stage. This is the single entrypoint every
 * acquisition path (Sync Agent ingest, shared-link import) must go through.
 */

import type { Conversation } from '../../shared/types';
import { normalizeConversation } from './normalize';
import { validateConversation } from './validate';
import { computeConversationHash, decideDedupe } from './dedupe';
import { indexConversationFts } from './index-fts';
import { chunkConversation, embedAndIndex, extractTopics, extractUrls, EnrichmentError } from './enrich';
import { writeLedger } from './ledger';
import {
  upsertConversation,
  replaceMessages,
  insertAttachments,
} from '../lib/repository';
import type { Bindings } from '../types';

export interface IngestResult {
  status: 'INGESTED' | 'UNCHANGED' | 'REJECTED' | 'ERROR';
  conversationId?: string;
  errors?: string[];
  enrichmentSkipped?: boolean;
}

export async function ingestConversation(
  env: Bindings,
  raw: Partial<Conversation>
): Promise<IngestResult> {
  const { DB, AI, VECTORIZE } = env;

  // 1. NORMALIZE
  const conv = normalizeConversation(raw);
  conv.topics = conv.topics.length ? conv.topics : extractTopics(conv);
  conv.urls = conv.urls.length ? conv.urls : extractUrls(conv);

  await writeLedger(DB, {
    provider: conv.provider,
    accountId: conv.accountId,
    conversationId: conv.id,
    providerConversationId: conv.providerConversationId,
    eventType: 'NORMALIZE',
    status: 'SUCCESS',
  });

  // 2. VALIDATE
  const validation = validateConversation(conv);
  if (!validation.valid) {
    await writeLedger(DB, {
      provider: conv.provider,
      accountId: conv.accountId,
      conversationId: conv.id,
      providerConversationId: conv.providerConversationId,
      eventType: 'VALIDATE',
      status: 'FAILURE',
      detail: validation.errors.join('; '),
    });
    return { status: 'REJECTED', errors: validation.errors };
  }
  await writeLedger(DB, {
    provider: conv.provider,
    accountId: conv.accountId,
    conversationId: conv.id,
    providerConversationId: conv.providerConversationId,
    eventType: 'VALIDATE',
    status: 'SUCCESS',
  });

  // 3. DEDUPLICATE
  const contentHash = await computeConversationHash(conv);
  const { decision, existing } = await decideDedupe(DB, conv, contentHash);

  if (decision === 'UNCHANGED') {
    await writeLedger(DB, {
      provider: conv.provider,
      accountId: conv.accountId,
      conversationId: existing!.id,
      providerConversationId: conv.providerConversationId,
      eventType: 'DEDUPE',
      status: 'SKIPPED',
      detail: 'Content unchanged since last sync',
      contentHash,
    });
    return { status: 'UNCHANGED', conversationId: existing!.id };
  }

  // If updating an existing conversation, reuse its internal id so
  // provenance and collection references stay stable across syncs.
  if (existing) conv.id = existing.id;

  await writeLedger(DB, {
    provider: conv.provider,
    accountId: conv.accountId,
    conversationId: conv.id,
    providerConversationId: conv.providerConversationId,
    eventType: 'DEDUPE',
    status: 'SUCCESS',
    detail: decision,
    contentHash,
  });

  // Persist conversation + messages + attachments
  try {
    await upsertConversation(DB, conv, contentHash);
    await replaceMessages(DB, conv.id, conv.messages);
    await insertAttachments(DB, conv);
  } catch (err) {
    await writeLedger(DB, {
      provider: conv.provider,
      accountId: conv.accountId,
      conversationId: conv.id,
      providerConversationId: conv.providerConversationId,
      eventType: 'ERROR',
      status: 'FAILURE',
      detail: `Storage write failed: ${(err as Error).message}`,
    });
    return { status: 'ERROR', errors: [(err as Error).message] };
  }

  // 4. INDEX (lexical)
  try {
    await indexConversationFts(DB, conv);
    await writeLedger(DB, {
      provider: conv.provider,
      accountId: conv.accountId,
      conversationId: conv.id,
      providerConversationId: conv.providerConversationId,
      eventType: 'INDEX',
      status: 'SUCCESS',
    });
  } catch (err) {
    await writeLedger(DB, {
      provider: conv.provider,
      accountId: conv.accountId,
      conversationId: conv.id,
      providerConversationId: conv.providerConversationId,
      eventType: 'INDEX',
      status: 'FAILURE',
      detail: (err as Error).message,
    });
  }

  // 5. ENRICH (semantic embeddings) — never fatal to ingestion
  let enrichmentSkipped = false;
  try {
    const chunks = chunkConversation(conv);
    await embedAndIndex(AI, VECTORIZE, DB, chunks, conv);
    await writeLedger(DB, {
      provider: conv.provider,
      accountId: conv.accountId,
      conversationId: conv.id,
      providerConversationId: conv.providerConversationId,
      eventType: 'ENRICH',
      status: 'SUCCESS',
      detail: `${chunks.length} chunks embedded`,
    });
  } catch (err) {
    enrichmentSkipped = true;
    const isEnrichErr = err instanceof EnrichmentError;
    await writeLedger(DB, {
      provider: conv.provider,
      accountId: conv.accountId,
      conversationId: conv.id,
      providerConversationId: conv.providerConversationId,
      eventType: 'ENRICH',
      status: 'FAILURE',
      detail: isEnrichErr ? err.message : `Unexpected enrichment error: ${(err as Error).message}`,
    });
    // No silent failure: conversation remains fully lexically searchable;
    // caller/UI surfaces "semantic index pending" via the ledger.
  }

  return { status: 'INGESTED', conversationId: conv.id, enrichmentSkipped };
}
