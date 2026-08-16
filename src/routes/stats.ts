import { Hono } from 'hono';
import type { AppEnv } from '../types';
import type { DashboardStats, Provider, ProviderStat } from '../../shared/types';
import { PROVIDERS } from '../../shared/types';
import { getRecentLedger } from '../ingestion/ledger';

const stats = new Hono<AppEnv>();

stats.get('/dashboard', async (c) => {
  const db = c.env.DB;

  const totals = await db
    .prepare(
      `SELECT
        (SELECT COUNT(*) FROM conversations) as conv_count,
        (SELECT COUNT(*) FROM messages) as msg_count,
        (SELECT COUNT(*) FROM accounts WHERE provider_identity_label IS NULL OR provider_identity_label != 'synthetic:shared-link') as acct_count,
        (SELECT COUNT(*) FROM attachments) as attach_count`
    )
    .first<any>();

  const { results: providerRows } = await db
    .prepare(
      `SELECT
         c.provider,
         COUNT(DISTINCT c.account_id) as account_count,
         COUNT(DISTINCT c.id) as conversation_count,
         SUM(c.message_count) as message_count,
         MAX(a.last_sync) as last_sync
       FROM conversations c
       LEFT JOIN accounts a ON a.id = c.account_id
       GROUP BY c.provider`
    )
    .all<any>();

  const providerMap = new Map<Provider, ProviderStat>();
  for (const row of providerRows) {
    providerMap.set(row.provider, {
      provider: row.provider,
      accountCount: row.account_count,
      conversationCount: row.conversation_count,
      messageCount: row.message_count ?? 0,
      lastSync: row.last_sync,
    });
  }
  // Ensure all 7 default providers always appear, even with zero data.
  const providerStats: ProviderStat[] = PROVIDERS.map(
    (p) => providerMap.get(p) ?? { provider: p, accountCount: 0, conversationCount: 0, messageCount: 0, lastSync: null }
  );

  const recentActivity = await getRecentLedger(db, 20);

  const attachmentBytes = await db
    .prepare('SELECT COALESCE(SUM(size), 0) as total FROM attachments')
    .first<{ total: number }>();

  const response: DashboardStats = {
    totalConversations: totals?.conv_count ?? 0,
    totalMessages: totals?.msg_count ?? 0,
    totalAccounts: totals?.acct_count ?? 0,
    totalAttachments: totals?.attach_count ?? 0,
    providerStats,
    recentActivity,
    storageBytesUsed: attachmentBytes?.total ?? 0,
  };

  return c.json(response);
});

export default stats;
