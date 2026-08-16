/**
 * Generic connector stub — implements the full Connector interface shape
 * for a provider that hasn't had its DOM/API extraction logic written yet.
 * Follow chatgpt.js as the reference implementation pattern to fill these
 * in: authenticate() waits for a login-success signal (URL change / DOM
 * marker), discoverConversations() reads the sidebar/list, getConversation()
 * opens each conversation and extracts messages.
 */
export function stubConnector(provider, loginUrl) {
  return {
    provider,
    minRequestIntervalMs: 1800,

    async authenticate(page) {
      await page.goto(loginUrl);
      console.log(`[${provider}] Please log in in the opened browser window. Waiting up to 5 minutes...`);
      // Generic heuristic: wait for the login URL to change away from the
      // login page. Replace with a provider-specific selector/URL check.
      try {
        await page.waitForFunction(
          (initial) => window.location.href !== initial,
          loginUrl,
          { timeout: 5 * 60 * 1000 }
        );
        return { success: true, connectionState: 'SYNCED', identityLabel: 'unknown (stub connector)' };
      } catch {
        return { success: false, connectionState: 'AUTH_REQUIRED', error: 'Login not detected within timeout' };
      }
    },

    async discoverConversations(_page, _cursor) {
      console.warn(`[${provider}] discoverConversations() is a stub — implement provider-specific list extraction.`);
      return { refs: [], nextCursor: null, rateLimited: false };
    },

    async getConversation(_page, providerConversationId) {
      throw new Error(`[${provider}] getConversation() not implemented for ${providerConversationId}`);
    },

    async getMessages(_page, _providerConversationId) {
      return [];
    },

    async getAttachments(_page, _attachment) {
      return null;
    },

    async getSharedConversation(_shareUrl) {
      // Public share-link reconstruction is handled server-side by the
      // Archive Worker itself (src/connectors/shared-link.ts) — no browser
      // session needed since the page is already public.
      return null;
    },

    async detectChanges(_page, _ref) {
      return true; // conservative default: always re-fetch until implemented
    },

    async disconnect(_page) {
      // Nothing to revoke locally beyond closing the browser context, which
      // index.js already does. Server-side credential purge happens via the
      // owner clicking "Disconnect" in THE ARCHIVE UI (DELETE /api/accounts/:id).
    },
  };
}
