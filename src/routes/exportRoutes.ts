import { Hono } from 'hono';
import type { AppEnv } from '../types';
import type { ExportRequest } from '../../shared/types';
import { getConversationById, listConversations, rowToConversation } from '../lib/repository';
import {
  conversationToMarkdown,
  conversationToPlaintext,
  conversationToJson,
  buildZipExport,
} from '../export/exporters';
import { writeLedger } from '../ingestion/ledger';

const exportRoutes = new Hono<AppEnv>();

async function resolveConversations(db: D1Database, req: ExportRequest) {
  if (req.conversationIds?.length) {
    const convs = await Promise.all(req.conversationIds.map((id) => getConversationById(db, id)));
    return convs.filter((c): c is NonNullable<typeof c> => !!c);
  }
  const { rows } = await listConversations(db, {
    providers: req.providers,
    accountIds: req.accountIds,
    collectionId: req.collectionId,
    limit: 10000,
    offset: 0,
  });
  const full = await Promise.all(rows.map((r) => getConversationById(db, r.id)));
  return full.filter((c): c is NonNullable<typeof c> => !!c);
}

exportRoutes.post('/', async (c) => {
  const body = await c.req.json<ExportRequest>().catch(() => null);
  if (!body?.format) return c.json({ error: 'INVALID_REQUEST' }, 400);

  const convs = await resolveConversations(c.env.DB, body);
  if (convs.length === 0) {
    return c.json({ error: 'NO_MATCHING_CONVERSATIONS' }, 404);
  }

  for (const conv of convs) {
    await writeLedger(c.env.DB, {
      provider: conv.provider,
      accountId: conv.accountId,
      conversationId: conv.id,
      providerConversationId: conv.providerConversationId,
      eventType: 'FETCH',
      status: 'SUCCESS',
      detail: `Exported as ${body.format}`,
    });
  }

  if (body.format === 'json') {
    const payload = convs.length === 1 ? conversationToJson(convs[0]) : JSON.stringify(convs, null, 2);
    return new Response(payload, {
      headers: {
        'Content-Type': 'application/json',
        'Content-Disposition': `attachment; filename="the-archive-export.json"`,
      },
    });
  }

  if (body.format === 'markdown') {
    const payload = convs.map(conversationToMarkdown).join('\n\n---\n\n');
    return new Response(payload, {
      headers: {
        'Content-Type': 'text/markdown',
        'Content-Disposition': `attachment; filename="the-archive-export.md"`,
      },
    });
  }

  if (body.format === 'plaintext') {
    const payload = convs.map(conversationToPlaintext).join('\n\n' + '='.repeat(60) + '\n\n');
    return new Response(payload, {
      headers: {
        'Content-Type': 'text/plain',
        'Content-Disposition': `attachment; filename="the-archive-export.txt"`,
      },
    });
  }

  if (body.format === 'zip') {
    const zipBytes = await buildZipExport(convs);
    return new Response(zipBytes, {
      headers: {
        'Content-Type': 'application/zip',
        'Content-Disposition': `attachment; filename="the-archive-export.zip"`,
      },
    });
  }

  return c.json({ error: 'UNSUPPORTED_FORMAT' }, 400);
});

export default exportRoutes;
