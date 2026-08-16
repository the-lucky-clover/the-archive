import { Hono } from 'hono';
import type { AppEnv } from '../types';
import {
  isOwnerConfigured,
  setupOwner,
  verifyPassphraseAndUnwrap,
  createSession,
  destroySession,
  setSessionCookie,
  clearSessionCookie,
  getSessionToken,
} from '../lib/auth';

const auth = new Hono<AppEnv>();

auth.get('/status', async (c) => {
  const configured = await isOwnerConfigured(c.env.DB);
  return c.json({ configured, authenticated: c.get('authenticated') });
});

auth.post('/setup', async (c) => {
  const configured = await isOwnerConfigured(c.env.DB);
  if (configured) {
    return c.json({ error: 'ALREADY_CONFIGURED', message: 'Owner already set up' }, 409);
  }
  const body = await c.req.json<{ passphrase: string }>().catch(() => null);
  if (!body?.passphrase || body.passphrase.length < 8) {
    return c.json({ error: 'INVALID_PASSPHRASE', message: 'Passphrase must be at least 8 characters' }, 400);
  }
  const masterKey = await setupOwner(c.env.DB, body.passphrase);
  const token = await createSession(c.env.DB, c.env.KV, masterKey);
  setSessionCookie(c, token);
  return c.json({ success: true });
});

auth.post('/login', async (c) => {
  const body = await c.req.json<{ passphrase: string }>().catch(() => null);
  if (!body?.passphrase) {
    return c.json({ error: 'INVALID_REQUEST', message: 'Passphrase required' }, 400);
  }
  try {
    const masterKey = await verifyPassphraseAndUnwrap(c.env.DB, body.passphrase);
    const token = await createSession(c.env.DB, c.env.KV, masterKey);
    setSessionCookie(c, token);
    return c.json({ success: true });
  } catch (err) {
    return c.json({ error: 'INVALID_PASSPHRASE', message: 'Incorrect passphrase' }, 401);
  }
});

auth.post('/logout', async (c) => {
  const token = getSessionToken(c);
  if (token) await destroySession(c.env.DB, c.env.KV, token);
  clearSessionCookie(c);
  return c.json({ success: true });
});

export default auth;
