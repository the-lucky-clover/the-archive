/**
 * Export system — "leave at any time with complete data".
 * Supports Markdown, plain text, JSON, and ZIP (bundling all formats +
 * attachments manifest) per conversation or in bulk.
 */

import JSZip from 'jszip';
import type { Conversation, Provider } from '../../shared/types';
import { PROVIDER_LABELS } from '../../shared/types';

export function conversationToMarkdown(conv: Conversation): string {
  const lines: string[] = [];
  lines.push(`# ${conv.title}`);
  lines.push('');
  lines.push(`- **Provider:** ${PROVIDER_LABELS[conv.provider]}`);
  lines.push(`- **Account:** ${conv.accountId}`);
  lines.push(`- **Provider Conversation ID:** ${conv.providerConversationId}`);
  lines.push(`- **Created:** ${conv.createdAt}`);
  lines.push(`- **Updated:** ${conv.updatedAt}`);
  if (conv.sourceMetadata.providerUrl) {
    lines.push(`- **Source URL:** ${conv.sourceMetadata.providerUrl}`);
  }
  if (conv.sourceMetadata.fromSharedLink) {
    lines.push(`- **Imported from shared link:** ${conv.sourceMetadata.sharedLinkUrl}`);
  }
  if (conv.topics.length) lines.push(`- **Topics:** ${conv.topics.join(', ')}`);
  lines.push('');
  lines.push('---');
  lines.push('');

  for (const msg of conv.messages) {
    const speaker = msg.role === 'user' ? '🧑 User' : msg.role === 'assistant' ? '🤖 Assistant' : msg.role;
    lines.push(`### ${speaker} — ${msg.timestamp}`);
    lines.push('');
    lines.push(msg.content);
    if (msg.citations?.length) {
      lines.push('');
      lines.push('**Citations:**');
      for (const c of msg.citations) {
        lines.push(`- [${c.title ?? c.url}](${c.url ?? ''})`);
      }
    }
    if (msg.attachments?.length) {
      lines.push('');
      lines.push('**Attachments:**');
      for (const a of msg.attachments) {
        lines.push(`- ${a.filename} (${a.mimeType ?? 'unknown type'})`);
      }
    }
    lines.push('');
  }

  return lines.join('\n');
}

export function conversationToPlaintext(conv: Conversation): string {
  const lines: string[] = [];
  lines.push(conv.title);
  lines.push(`Provider: ${PROVIDER_LABELS[conv.provider]} | Account: ${conv.accountId}`);
  lines.push(`Provider Conversation ID: ${conv.providerConversationId}`);
  lines.push('='.repeat(60));
  for (const msg of conv.messages) {
    lines.push('');
    lines.push(`[${msg.timestamp}] ${msg.role.toUpperCase()}:`);
    lines.push(msg.content);
  }
  return lines.join('\n');
}

export function conversationToJson(conv: Conversation): string {
  return JSON.stringify(conv, null, 2);
}

export async function buildZipExport(conversations: Conversation[]): Promise<Uint8Array> {
  const zip = new JSZip();

  const byProvider: Record<string, Conversation[]> = {};
  for (const conv of conversations) {
    (byProvider[conv.provider] ??= []).push(conv);
  }

  for (const [provider, convs] of Object.entries(byProvider)) {
    const folder = zip.folder(provider)!;
    for (const conv of convs) {
      const safeTitle = conv.title.replace(/[^a-z0-9-_ ]/gi, '_').slice(0, 60);
      const base = `${safeTitle}_${conv.id}`;
      folder.file(`${base}.md`, conversationToMarkdown(conv));
      folder.file(`${base}.json`, conversationToJson(conv));
      folder.file(`${base}.txt`, conversationToPlaintext(conv));
    }
  }

  // Top-level manifest with full provenance ledger summary for the export.
  const manifest = {
    exportedAt: new Date().toISOString(),
    totalConversations: conversations.length,
    byProvider: Object.fromEntries(
      Object.entries(byProvider).map(([p, c]) => [p, c.length])
    ),
    conversations: conversations.map((c) => ({
      id: c.id,
      provider: c.provider,
      accountId: c.accountId,
      providerConversationId: c.providerConversationId,
      title: c.title,
      messageCount: c.messages.length,
    })),
  };
  zip.file('manifest.json', JSON.stringify(manifest, null, 2));
  zip.file(
    'README.txt',
    'THE ARCHIVE — Full Export\n' +
      '==========================\n\n' +
      'This archive contains your complete conversation history exported from\n' +
      'THE ARCHIVE, organized by provider. Each conversation is exported in\n' +
      'three formats (.md, .json, .txt). See manifest.json for a full index\n' +
      'with provenance (provider, account, provider conversation id).\n'
  );

  return zip.generateAsync({ type: 'uint8array' });
}
