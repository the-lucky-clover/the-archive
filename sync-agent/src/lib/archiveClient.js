/**
 * Thin HTTP client the Sync Agent uses to talk to THE ARCHIVE's Worker API.
 * Every call is authenticated with the scoped, revocable ingest token
 * obtained via the pairing-code flow (never the owner's session cookie).
 */

async function request(archiveUrl, method, path, token, body) {
  const res = await fetch(`${archiveUrl}${path}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => null);
  if (!res.ok) throw new Error((data && (data.message || data.error)) || `Request failed (${res.status})`);
  return data;
}

export async function redeemPairingCode(archiveUrl, pairingCode) {
  return request(archiveUrl, 'POST', '/api/accounts/pairing/redeem', null, { pairingCode });
}

export async function reportAuth(archiveUrl, token, accountId, payload) {
  return request(archiveUrl, 'POST', `/api/accounts/${accountId}/report-auth`, token, payload);
}

export async function reportError(archiveUrl, token, accountId, payload) {
  return request(archiveUrl, 'POST', `/api/accounts/${accountId}/report-error`, token, payload);
}

export async function ingestConversation(archiveUrl, token, conversation) {
  return request(archiveUrl, 'POST', '/api/ingest/conversation', token, conversation);
}

export async function createSyncJob(archiveUrl, token) {
  const { job } = await request(archiveUrl, 'POST', '/api/sync/agent/jobs', token);
  return job;
}

export async function transitionSyncJob(archiveUrl, token, jobId, payload) {
  const { job } = await request(archiveUrl, 'POST', `/api/sync/agent/jobs/${jobId}/transition`, token, payload);
  return job;
}
