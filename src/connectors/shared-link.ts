/**
 * Shared-link conversation reconstruction.
 * =========================================
 * This is the one acquisition path the Worker performs directly (no
 * authenticated session required, because the provider itself made the
 * page public). It fetches the public share URL server-side, then extracts
 * the conversation using provider-specific parsing where the share page
 * embeds structured data (e.g. Next.js `__NEXT_DATA__`, or JSON-LD), and
 * falls back to a readable full-text extraction (clearly labeled as a raw
 * import) when structured data isn't found. Every result carries full
 * provenance: providerUrl = the share link itself, fromSharedLink = true.
 */

import type { Conversation, Message, Provider } from '../../shared/types';
import { newId, nowIso } from '../lib/ids';
import { sha256Hex } from '../lib/crypto';

const SHARE_URL_PATTERNS: Record<Provider, RegExp[]> = {
  chatgpt: [/^https:\/\/(chatgpt\.com|chat\.openai\.com)\/share\/[a-zA-Z0-9-]+/],
  claude: [/^https:\/\/claude\.ai\/share\/[a-zA-Z0-9-]+/],
  gemini: [/^https:\/\/g\.co\/gemini\/share\/[a-zA-Z0-9]+/, /^https:\/\/gemini\.google\.com\/share\/[a-zA-Z0-9]+/],
  perplexity: [/^https:\/\/(www\.)?perplexity\.ai\/search\/[a-zA-Z0-9-]+/],
  grok: [/^https:\/\/(grok\.com|x\.com)\/share\/[a-zA-Z0-9-]+/],
  manus: [/^https:\/\/manus\.im\/share\/[a-zA-Z0-9-]+/],
  genspark: [/^https:\/\/www\.genspark\.ai\/(agents|share)\/[a-zA-Z0-9-?=&]+/],
};

export function detectProviderFromShareUrl(url: string): Provider | null {
  for (const [provider, patterns] of Object.entries(SHARE_URL_PATTERNS) as [
    Provider,
    RegExp[]
  ][]) {
    if (patterns.some((p) => p.test(url))) return provider;
  }
  return null;
}

function stripHtml(html: string): string {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|li|h[1-6])>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function extractTitle(html: string): string {
  const og = html.match(/<meta[^>]+property=["']og:title["'][^>]+content=["']([^"']+)["']/i);
  if (og) return og[1];
  const t = html.match(/<title>([^<]+)<\/title>/i);
  if (t) return t[1].trim();
  return '(shared conversation)';
}

/** Try to find a Next.js __NEXT_DATA__ JSON blob (ChatGPT/Claude style share pages). */
function extractNextData(html: string): unknown | null {
  const m = html.match(
    /<script id="__NEXT_DATA__"[^>]*type="application\/json"[^>]*>([\s\S]*?)<\/script>/i
  );
  if (!m) return null;
  try {
    return JSON.parse(m[1]);
  } catch {
    return null;
  }
}

/** Deep-search a parsed JSON object for a ChatGPT-style `mapping` node (message tree). */
function findChatGptMapping(obj: unknown, depth = 0): Record<string, any> | null {
  if (!obj || typeof obj !== 'object' || depth > 8) return null;
  const rec = obj as Record<string, unknown>;
  if (rec.mapping && typeof rec.mapping === 'object') {
    return rec.mapping as Record<string, any>;
  }
  for (const key of Object.keys(rec)) {
    const found = findChatGptMapping(rec[key], depth + 1);
    if (found) return found;
  }
  return null;
}

function chatGptMappingToMessages(mapping: Record<string, any>): Message[] {
  const nodes = Object.values(mapping);
  const withContent = nodes.filter(
    (n: any) => n?.message?.content?.parts?.length && n.message.author?.role !== 'system'
  );
  withContent.sort((a: any, b: any) => (a.message.create_time ?? 0) - (b.message.create_time ?? 0));
  return withContent.map((n: any) => {
    const parts = (n.message.content.parts || []).filter((p: any) => typeof p === 'string');
    return {
      id: newId('msg'),
      role: n.message.author?.role === 'assistant' ? 'assistant' : 'user',
      content: parts.join('\n\n'),
      timestamp: n.message.create_time
        ? new Date(n.message.create_time * 1000).toISOString()
        : nowIso(),
      attachments: [],
      citations: [],
      metadata: { rawNodeId: n.id },
    } satisfies Message;
  });
}

/** Fallback: turn the whole visible page text into a single raw-import message. */
function rawTextFallbackMessages(html: string): Message[] {
  const text = stripHtml(html);
  return [
    {
      id: newId('msg'),
      role: 'assistant',
      content: text,
      timestamp: nowIso(),
      attachments: [],
      citations: [],
      metadata: { rawImport: true, note: 'Structured data not found; extracted visible page text.' },
    },
  ];
}

export async function reconstructFromSharedLink(shareUrl: string): Promise<Conversation | null> {
  const provider = detectProviderFromShareUrl(shareUrl);
  if (!provider) return null;

  const resp = await fetch(shareUrl, {
    headers: {
      'User-Agent':
        'Mozilla/5.0 (compatible; TheArchive/1.0; +personal-archive-tool; authenticated-owner-only)',
      Accept: 'text/html',
    },
  });
  if (!resp.ok) return null;
  const html = await resp.text();

  const title = extractTitle(html);
  let messages: Message[] = [];

  if (provider === 'chatgpt') {
    const nextData = extractNextData(html);
    const mapping = nextData ? findChatGptMapping(nextData) : null;
    messages = mapping ? chatGptMappingToMessages(mapping) : rawTextFallbackMessages(html);
  } else {
    // Claude, Gemini, Perplexity, Grok, manus, genspark: try generic __NEXT_DATA__
    // JSON-LD first; providers not on Next.js fall back to text extraction.
    const nextData = extractNextData(html);
    if (nextData) {
      const mapping = findChatGptMapping(nextData); // some clones use similar shape
      messages = mapping ? chatGptMappingToMessages(mapping) : rawTextFallbackMessages(html);
    } else {
      messages = rawTextFallbackMessages(html);
    }
  }

  const providerConversationId = shareUrl.split('/').filter(Boolean).pop() || newId('share');
  const contentHash = await sha256Hex(messages.map((m) => m.content).join('\n---\n'));

  const conversation: Conversation = {
    id: newId('conv'),
    provider,
    accountId: '', // filled in by caller with the per-provider "Shared Links" synthetic account
    providerConversationId: `shared:${providerConversationId}`,
    title,
    createdAt: nowIso(),
    updatedAt: nowIso(),
    participants: ['user', 'assistant'],
    messages,
    files: [],
    urls: [shareUrl],
    topics: [],
    embeddings: [],
    sourceMetadata: {
      providerUrl: shareUrl,
      fromSharedLink: true,
      sharedLinkUrl: shareUrl,
      model: null,
      tags: [],
    },
    originalProviderData: { contentHash, fetchedAt: nowIso() },
  };

  return conversation;
}
