/**
 * ChatGPT connector — reference implementation pattern for the Sync Agent.
 *
 * Strategy: after the user authenticates in the isolated Playwright profile,
 * the ChatGPT web app itself calls its own backend API
 * (chatgpt.com/backend-api/conversations) using the session cookie that was
 * just established. We reuse that already-authenticated browser context to
 * call the same endpoint via page.evaluate(fetch(...)) — this is exactly
 * the same request the user's own browser makes, we simply read the
 * response, we never touch or store the password, and we never bypass any
 * auth/MFA/CAPTCHA (the user already passed all of that to get the cookie).
 *
 * NOTE: This is a real, working pattern — but ChatGPT's exact endpoint
 * shapes change over time. Treat the selectors/paths below as a maintained
 * reference to adapt, not an immutable contract.
 */

const BASE = 'https://chatgpt.com';

export const chatgptConnector = {
  provider: 'chatgpt',
  minRequestIntervalMs: 1500,

  async authenticate(page) {
    await page.goto(`${BASE}/`);
    console.log('[chatgpt] Please log in in the opened browser window (MFA is fine). Waiting up to 5 minutes...');
    try {
      await page.waitForSelector('nav', { timeout: 5 * 60 * 1000 });
      const identity = await page
        .evaluate(async () => {
          const res = await fetch('/backend-api/me', { credentials: 'include' });
          if (!res.ok) return null;
          const data = await res.json().catch(() => null);
          return data?.email || data?.name || null;
        })
        .catch(() => null);
      return { success: true, connectionState: 'SYNCED', identityLabel: identity || 'ChatGPT user' };
    } catch {
      return { success: false, connectionState: 'AUTH_REQUIRED', error: 'Login not detected within timeout' };
    }
  },

  async discoverConversations(page, cursor) {
    const offset = cursor ? Number(cursor) : 0;
    const limit = 20;
    const result = await page.evaluate(
      async ({ offset, limit }) => {
        const res = await fetch(`/backend-api/conversations?offset=${offset}&limit=${limit}&order=updated`, {
          credentials: 'include',
        });
        if (res.status === 429) return { rateLimited: true };
        if (!res.ok) throw new Error(`discover failed: ${res.status}`);
        const data = await res.json();
        return { items: data.items || [], total: data.total ?? 0 };
      },
      { offset, limit }
    );

    if (result.rateLimited) return { refs: [], nextCursor: cursor, rateLimited: true };

    const refs = result.items.map((it) => ({
      providerConversationId: it.id,
      title: it.title || '(untitled)',
      updatedAt: it.update_time ? new Date(it.update_time * 1000).toISOString() : new Date().toISOString(),
      changeToken: it.update_time ? String(it.update_time) : null,
    }));

    const nextCursor = offset + limit < (result.total || 0) ? String(offset + limit) : null;
    return { refs, nextCursor, rateLimited: false };
  },

  async getConversation(page, providerConversationId) {
    const raw = await page.evaluate(async (id) => {
      const res = await fetch(`/backend-api/conversation/${id}`, { credentials: 'include' });
      if (!res.ok) throw new Error(`fetch conversation failed: ${res.status}`);
      return res.json();
    }, providerConversationId);

    const nodes = Object.values(raw.mapping || {});
    const withContent = nodes.filter(
      (n) => n?.message?.content?.parts?.length && n.message.author?.role !== 'system'
    );
    withContent.sort((a, b) => (a.message.create_time ?? 0) - (b.message.create_time ?? 0));

    const messages = withContent.map((n) => ({
      id: `msg_${n.id}`,
      role: n.message.author?.role === 'assistant' ? 'assistant' : 'user',
      content: (n.message.content.parts || []).filter((p) => typeof p === 'string').join('\n\n'),
      timestamp: n.message.create_time ? new Date(n.message.create_time * 1000).toISOString() : new Date().toISOString(),
      attachments: [],
      citations: [],
      metadata: { rawNodeId: n.id },
    }));

    return {
      provider: 'chatgpt',
      providerConversationId,
      title: raw.title || '(untitled)',
      createdAt: raw.create_time ? new Date(raw.create_time * 1000).toISOString() : new Date().toISOString(),
      updatedAt: raw.update_time ? new Date(raw.update_time * 1000).toISOString() : new Date().toISOString(),
      participants: ['user', 'assistant'],
      messages,
      files: [],
      urls: [],
      topics: [],
      embeddings: [],
      sourceMetadata: {
        providerUrl: `${BASE}/c/${providerConversationId}`,
        fromSharedLink: false,
        sharedLinkUrl: null,
        model: raw.default_model_slug || null,
        tags: [],
      },
      originalProviderData: null, // set to `raw` if you want full audit payloads stored (larger ingest size)
    };
  },

  async getMessages(page, providerConversationId) {
    const conv = await this.getConversation(page, providerConversationId);
    return conv.messages;
  },

  async getAttachments(_page, _attachment) {
    return null; // TODO: authenticated file download via /backend-api/files/:id/download
  },

  async getSharedConversation(_shareUrl) {
    return null; // handled server-side, see src/connectors/shared-link.ts
  },

  async detectChanges(_page, _ref) {
    return true;
  },

  async disconnect(_page) {},
};
