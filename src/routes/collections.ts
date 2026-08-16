import { Hono } from 'hono';
import type { AppEnv } from '../types';
import {
  createCollection,
  listCollections,
  deleteCollection,
  addToCollection,
  removeFromCollection,
  listConversations,
  rowToConversation,
} from '../lib/repository';

const collections = new Hono<AppEnv>();

collections.get('/', async (c) => {
  const list = await listCollections(c.env.DB);
  return c.json({ collections: list });
});

collections.post('/', async (c) => {
  const body = await c.req.json<{ name: string; description?: string }>().catch(() => null);
  if (!body?.name?.trim()) return c.json({ error: 'INVALID_REQUEST' }, 400);
  const coll = await createCollection(c.env.DB, body.name.trim(), body.description ?? null);
  return c.json({ collection: coll });
});

collections.get('/:id/items', async (c) => {
  const { rows, total } = await listConversations(c.env.DB, { collectionId: c.req.param('id') });
  return c.json({ conversations: rows.map((r) => rowToConversation(r)), total });
});

collections.post('/:id/items', async (c) => {
  const body = await c.req
    .json<{ conversationId: string; messageId?: string | null; note?: string | null }>()
    .catch(() => null);
  if (!body?.conversationId) return c.json({ error: 'INVALID_REQUEST' }, 400);
  await addToCollection(c.env.DB, c.req.param('id'), body.conversationId, body.messageId ?? null, body.note ?? null);
  return c.json({ success: true });
});

collections.delete('/items/:itemId', async (c) => {
  await removeFromCollection(c.env.DB, c.req.param('itemId'));
  return c.json({ success: true });
});

collections.delete('/:id', async (c) => {
  await deleteCollection(c.env.DB, c.req.param('id'));
  return c.json({ success: true });
});

export default collections;
