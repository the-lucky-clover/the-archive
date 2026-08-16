import { Hono } from 'hono';
import type { AppEnv } from '../types';
import type { Provider } from '../../shared/types';
import {
  listConversations,
  getConversationById,
  deleteConversation,
  rowToConversation,
} from '../lib/repository';
import { getLedgerForConversation } from '../ingestion/ledger';
import { reconstructFromSharedLink, detectProviderFromShareUrl } from '../connectors/shared-link';
import { ingestConversation } from '../ingestion/pipeline';
import { getOrCreateSharedLinkAccount } from '../lib/repository';

const conversations = new Hono<AppEnv>();

conversations.get('/', async (c) => {
  const providers = c.req.query('providers')?.split(',').filter(Boolean) as Provider[] | undefined;
  const accountIds = c.req.query('accountIds')?.split(',').filter(Boolean);
  const dateFrom = c.req.query('dateFrom') ?? undefined;
  const dateTo = c.req.query('dateTo') ?? undefined;
  const collectionId = c.req.query('collectionId') ?? undefined;
  const limit = Number(c.req.query('limit') ?? '50');
  const offset = Number(c.req.query('offset') ?? '0');

  const { rows, total } = await listConversations(c.env.DB, {
    providers,
    accountIds,
    dateFrom,
    dateTo,
    collectionId,
    limit,
    offset,
  });

  return c.json({
    conversations: rows.map((r) => rowToConversation(r)),
    total,
    limit,
    offset,
  });
});

conversations.get('/:id', async (c) => {
  const conv = await getConversationById(c.env.DB, c.req.param('id'));
  if (!conv) return c.json({ error: 'NOT_FOUND' }, 404);
  return c.json({ conversation: conv });
});

conversations.get('/:id/provenance', async (c) => {
  const entries = await getLedgerForConversation(c.env.DB, c.req.param('id'));
  return c.json({ entries });
});

conversations.delete('/:id', async (c) => {
  await deleteConversation(c.env.DB, c.req.param('id'));
  return c.json({ success: true });
});

/** Conversation reconstruction from a public shared link — no auth needed. */
conversations.post('/import-shared-link', async (c) => {
  const body = await c.req.json<{ url: string }>().catch(() => null);
  if (!body?.url) return c.json({ error: 'INVALID_REQUEST' }, 400);

  const provider = detectProviderFromShareUrl(body.url);
  if (!provider) {
    return c.json(
      { error: 'UNSUPPORTED_URL', message: 'This URL does not match a supported provider share-link format' },
      400
    );
  }

  const conv = await reconstructFromSharedLink(body.url);
  if (!conv) {
    return c.json({ error: 'FETCH_FAILED', message: 'Could not fetch or parse the shared conversation' }, 502);
  }

  const sharedAccount = await getOrCreateSharedLinkAccount(c.env.DB, provider);
  conv.accountId = sharedAccount.id;

  const result = await ingestConversation(c.env, conv);
  const status = result.status === 'ERROR' ? 500 : result.status === 'REJECTED' ? 422 : 200;
  return c.json({ ...result, provider }, status);
});

export default conversations;
