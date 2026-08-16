import { Hono } from 'hono';
import type { AppEnv } from '../types';
import { PROVIDERS, PROVIDER_LABELS, type Provider } from '../../shared/types';
import {
  createAccount,
  listAccounts,
  getAccount,
  updateAccountState,
  deleteAccount,
  setAccountCredentials,
} from '../lib/repository';
import { PROVIDER_CAPABILITIES } from '../connectors/base';
import { encryptCredential } from '../lib/crypto';
import { newId, nowIso } from '../lib/ids';
import { writeLedger } from '../ingestion/ledger';

const accounts = new Hono<AppEnv>();

accounts.get('/providers', (c) => {
  return c.json({
    providers: PROVIDERS.map((p) => ({
      id: p,
      label: PROVIDER_LABELS[p],
      capabilities: PROVIDER_CAPABILITIES[p],
    })),
  });
});

accounts.get('/', async (c) => {
  const list = await listAccounts(c.env.DB);
  // Never leak encrypted credential blobs to the frontend.
  const safe = list.map(({ credentials, ...rest }) => rest);
  return c.json({ accounts: safe });
});

accounts.post('/', async (c) => {
  const body = await c.req.json<{ provider: Provider; label: string }>().catch(() => null);
  if (!body?.provider || !PROVIDERS.includes(body.provider)) {
    return c.json({ error: 'INVALID_PROVIDER' }, 400);
  }
  const label = (body.label || 'Personal').trim().slice(0, 60);
  const account = await createAccount(c.env.DB, body.provider, label);
  await writeLedger(c.env.DB, {
    provider: body.provider,
    accountId: account.id,
    eventType: 'DISCOVERY',
    status: 'SUCCESS',
    detail: `Account "${label}" registered (not yet connected)`,
  });
  const { credentials, ...safe } = account;
  return c.json({ account: safe });
});

/**
 * Begin a connect flow: generates a short-lived pairing code the user pastes
 * into the local Sync Agent. The Sync Agent exchanges this code (once, over
 * HTTPS) for a scoped ingest token bound to this exact account id. The
 * Archive server never sends a browser anywhere and never touches the
 * provider itself — the Sync Agent performs the actual human-in-the-loop
 * browser authentication on the user's own machine.
 */
accounts.post('/:id/connect', async (c) => {
  const id = c.req.param('id');
  const account = await getAccount(c.env.DB, id);
  if (!account) return c.json({ error: 'NOT_FOUND' }, 404);

  const pairingCode = newId('pair');
  await c.env.KV.put(
    `pairing:${pairingCode}`,
    JSON.stringify({ accountId: id, provider: account.provider, createdAt: nowIso() }),
    { expirationTtl: 600 } // 10 minutes to complete pairing
  );

  await updateAccountState(c.env.DB, id, {
    connectionState: 'CONNECTING',
    lastAttempt: nowIso(),
  });

  return c.json({
    pairingCode,
    expiresInSeconds: 600,
    instructions:
      'Open the Sync Agent on your computer, choose this provider/account, and enter this pairing code. ' +
      'The Sync Agent will open an isolated browser profile for you to log in yourself. ' +
      'No password is ever sent to or stored by THE ARCHIVE.',
    capabilities: PROVIDER_CAPABILITIES[account.provider],
  });
});

/**
 * Called by the local Sync Agent to redeem a pairing code and obtain a
 * long-lived (revocable) ingest token scoped to one account.
 */
accounts.post('/pairing/redeem', async (c) => {
  const body = await c.req.json<{ pairingCode: string }>().catch(() => null);
  if (!body?.pairingCode) return c.json({ error: 'INVALID_REQUEST' }, 400);

  const raw = await c.env.KV.get(`pairing:${body.pairingCode}`);
  if (!raw) return c.json({ error: 'EXPIRED_OR_INVALID_CODE' }, 400);
  const { accountId } = JSON.parse(raw) as { accountId: string };
  await c.env.KV.delete(`pairing:${body.pairingCode}`);

  const ingestToken = newId('ingest') + '.' + crypto.randomUUID();
  await c.env.KV.put(`ingest_token:${ingestToken}`, accountId, {
    // No expiry: revocable via disconnect(), not time-boxed, since sync is ongoing.
  });

  return c.json({ ingestToken, accountId });
});

/**
 * Called by the Sync Agent once login succeeds in the isolated browser
 * profile, to report the identity it observed (e.g. email/handle) and mark
 * the account SYNCING. Session cookies/tokens themselves are encrypted here
 * with the owner's master key before storage.
 */
accounts.post('/:id/report-auth', async (c) => {
  const id = c.req.param('id');
  const masterKey = c.get('masterKey');
  if (!masterKey) return c.json({ error: 'AUTH_REQUIRED' }, 401);

  const account = await getAccount(c.env.DB, id);
  if (!account) return c.json({ error: 'NOT_FOUND' }, 404);

  const body = await c.req
    .json<{ identityLabel?: string; sessionCredential?: unknown }>()
    .catch(() => null);
  if (!body) return c.json({ error: 'INVALID_REQUEST' }, 400);

  if (body.sessionCredential) {
    const enc = await encryptCredential(masterKey, body.sessionCredential);
    await setAccountCredentials(c.env.DB, id, enc);
  }

  await updateAccountState(c.env.DB, id, {
    connectionState: 'SYNCED',
    providerIdentityLabel: body.identityLabel ?? account.providerIdentityLabel,
    lastError: null,
  });

  await writeLedger(c.env.DB, {
    provider: account.provider,
    accountId: id,
    eventType: 'DISCOVERY',
    status: 'SUCCESS',
    detail: `Authenticated as ${body.identityLabel ?? 'unknown identity'}`,
  });

  return c.json({ success: true });
});

accounts.post('/:id/report-error', async (c) => {
  const id = c.req.param('id');
  const account = await getAccount(c.env.DB, id);
  if (!account) return c.json({ error: 'NOT_FOUND' }, 404);

  const body = await c.req
    .json<{ state: 'AUTH_REQUIRED' | 'RATE_LIMITED' | 'ERROR'; detail?: string; retryAfter?: string }>()
    .catch(() => null);
  if (!body) return c.json({ error: 'INVALID_REQUEST' }, 400);

  await updateAccountState(c.env.DB, id, {
    connectionState: body.state,
    lastError: body.detail ?? null,
    retryAfter: body.retryAfter ?? null,
  });

  await writeLedger(c.env.DB, {
    provider: account.provider,
    accountId: id,
    eventType: 'ERROR',
    status: 'FAILURE',
    detail: body.detail ?? body.state,
  });

  return c.json({ success: true });
});

accounts.post('/:id/pause', async (c) => {
  const id = c.req.param('id');
  await updateAccountState(c.env.DB, id, { connectionState: 'PAUSED' });
  return c.json({ success: true });
});

accounts.post('/:id/resume', async (c) => {
  const id = c.req.param('id');
  await updateAccountState(c.env.DB, id, { connectionState: 'SYNCED' });
  return c.json({ success: true });
});

accounts.delete('/:id', async (c) => {
  const id = c.req.param('id');
  const account = await getAccount(c.env.DB, id);
  if (!account) return c.json({ error: 'NOT_FOUND' }, 404);

  await writeLedger(c.env.DB, {
    provider: account.provider,
    accountId: id,
    eventType: 'DISCOVERY',
    status: 'SUCCESS',
    detail: 'Account disconnected by user; credentials purged',
  });

  // Purge encrypted credentials & every ingest token bound to this account
  // before deleting, per "user owns the data / revocable tokens" principle.
  await setAccountCredentials(c.env.DB, id, null);
  const tokenList = await c.env.KV.list({ prefix: 'ingest_token:' });
  for (const key of tokenList.keys) {
    const boundAccountId = await c.env.KV.get(key.name);
    if (boundAccountId === id) await c.env.KV.delete(key.name);
  }
  await deleteAccount(c.env.DB, id);
  return c.json({ success: true });
});

export default accounts;
