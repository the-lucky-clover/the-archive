// THE ARCHIVE — API client
// Thin wrapper over fetch(). Session cookie is httpOnly, sent automatically.
const Api = (() => {
  async function request(method, path, body) {
    const opts = {
      method,
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
    };
    if (body !== undefined) opts.body = JSON.stringify(body);
    const res = await fetch(`/api${path}`, opts);
    const isJson = (res.headers.get('content-type') || '').includes('application/json');
    const data = isJson ? await res.json().catch(() => null) : await res.blob();
    if (!res.ok) {
      const err = new Error((data && data.message) || (data && data.error) || `Request failed (${res.status})`);
      err.status = res.status;
      err.code = data && data.error;
      throw err;
    }
    return data;
  }

  return {
    get: (path) => request('GET', path),
    post: (path, body) => request('POST', path, body ?? {}),
    del: (path) => request('DELETE', path),

    // Auth
    authStatus: () => request('GET', '/auth/status'),
    setup: (passphrase) => request('POST', '/auth/setup', { passphrase }),
    login: (passphrase) => request('POST', '/auth/login', { passphrase }),
    logout: () => request('POST', '/auth/logout'),

    // Providers / Accounts
    listProviders: () => request('GET', '/accounts/providers'),
    listAccounts: () => request('GET', '/accounts'),
    createAccount: (provider, label) => request('POST', '/accounts', { provider, label }),
    connectAccount: (id) => request('POST', `/accounts/${id}/connect`),
    pauseAccount: (id) => request('POST', `/accounts/${id}/pause`),
    resumeAccount: (id) => request('POST', `/accounts/${id}/resume`),
    deleteAccount: (id) => request('DELETE', `/accounts/${id}`),

    // Conversations
    listConversations: (params) => request('GET', `/conversations?${new URLSearchParams(params)}`),
    getConversation: (id) => request('GET', `/conversations/${id}`),
    getProvenance: (id) => request('GET', `/conversations/${id}/provenance`),
    deleteConversation: (id) => request('DELETE', `/conversations/${id}`),
    importSharedLink: (url) => request('POST', '/conversations/import-shared-link', { url }),

    // Search
    search: (params) => request('GET', `/search?${new URLSearchParams(params)}`),

    // Collections
    listCollections: () => request('GET', '/collections'),
    createCollection: (name, description) => request('POST', '/collections', { name, description }),
    collectionItems: (id) => request('GET', `/collections/${id}/items`),
    addToCollection: (id, conversationId, messageId, note) =>
      request('POST', `/collections/${id}/items`, { conversationId, messageId, note }),
    removeCollectionItem: (itemId) => request('DELETE', `/collections/items/${itemId}`),
    deleteCollection: (id) => request('DELETE', `/collections/${id}`),

    // Sync
    listSyncJobs: () => request('GET', '/sync/jobs'),
    accountSyncJobs: (accountId) => request('GET', `/sync/jobs/account/${accountId}`),
    recentLedger: (limit) => request('GET', `/sync/ledger?limit=${limit || 50}`),
    conversationLedger: (id) => request('GET', `/sync/ledger/conversation/${id}`),
    pauseJob: (id) => request('POST', `/sync/jobs/${id}/pause`),
    resumeJob: (id) => request('POST', `/sync/jobs/${id}/resume`),

    // Stats
    dashboard: () => request('GET', '/stats/dashboard'),

    // Export (returns a Blob)
    async exportData(payload) {
      const res = await fetch('/api/export', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify(payload),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.message || data.error || 'Export failed');
      }
      const blob = await res.blob();
      const disposition = res.headers.get('content-disposition') || '';
      const match = disposition.match(/filename="([^"]+)"/);
      return { blob, filename: match ? match[1] : 'export' };
    },
  };
})();
