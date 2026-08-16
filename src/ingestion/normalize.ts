/**
 * Normalize stage. Connectors (running in the Sync Agent) may hand us
 * slightly provider-shaped payloads (e.g. missing ids, unsorted messages,
 * inconsistent timestamps). This stage forces every conversation into the
 * exact canonical shape defined in shared/types.ts before anything else
 * touches it.
 */

import type { Conversation, Message } from '../../shared/types';
import { newId, nowIso } from '../lib/ids';

export function normalizeConversation(input: Partial<Conversation>): Conversation {
  const messages: Message[] = (input.messages ?? [])
    .map((m) => normalizeMessage(m))
    .sort((a, b) => Date.parse(a.timestamp) - Date.parse(b.timestamp));

  const createdAt =
    input.createdAt && !isNaN(Date.parse(input.createdAt))
      ? input.createdAt
      : messages[0]?.timestamp ?? nowIso();

  const updatedAt =
    input.updatedAt && !isNaN(Date.parse(input.updatedAt))
      ? input.updatedAt
      : messages[messages.length - 1]?.timestamp ?? createdAt;

  return {
    id: input.id ?? newId('conv'),
    provider: input.provider as Conversation['provider'],
    accountId: input.accountId ?? '',
    providerConversationId: input.providerConversationId ?? newId('pconv'),
    title: (input.title ?? '').trim() || deriveTitleFromMessages(messages),
    createdAt,
    updatedAt,
    participants: input.participants?.length ? input.participants : deriveParticipants(messages),
    messages,
    files: input.files ?? [],
    urls: input.urls ?? [],
    topics: input.topics ?? [],
    embeddings: input.embeddings ?? [],
    sourceMetadata: {
      providerUrl: input.sourceMetadata?.providerUrl ?? null,
      fromSharedLink: input.sourceMetadata?.fromSharedLink ?? false,
      sharedLinkUrl: input.sourceMetadata?.sharedLinkUrl ?? null,
      model: input.sourceMetadata?.model ?? null,
      tags: input.sourceMetadata?.tags ?? [],
    },
    originalProviderData: input.originalProviderData ?? null,
  };
}

function normalizeMessage(input: Partial<Message>): Message {
  return {
    id: input.id ?? newId('msg'),
    role: (input.role as Message['role']) ?? 'user',
    content: input.content ?? '',
    timestamp:
      input.timestamp && !isNaN(Date.parse(input.timestamp)) ? input.timestamp : nowIso(),
    attachments: input.attachments ?? [],
    citations: input.citations ?? [],
    metadata: input.metadata ?? {},
  };
}

function deriveTitleFromMessages(messages: Message[]): string {
  const firstUser = messages.find((m) => m.role === 'user');
  const text = (firstUser ?? messages[0])?.content ?? '';
  const trimmed = text.replace(/\s+/g, ' ').trim();
  return trimmed.length > 80 ? trimmed.slice(0, 77) + '...' : trimmed || '(untitled conversation)';
}

function deriveParticipants(messages: Message[]): string[] {
  const roles = new Set(messages.map((m) => m.role));
  return Array.from(roles);
}
