import { Hono } from 'hono';
import type { AppEnv } from '../types';
import type { Provider, MessageRole, SearchMode } from '../../shared/types';
import { runSearch } from '../search/hybrid';

const search = new Hono<AppEnv>();

search.get('/', async (c) => {
  const q = c.req.query('q') ?? '';
  const mode = (c.req.query('mode') as SearchMode) || 'hybrid';
  const providers = c.req.query('providers')?.split(',').filter(Boolean) as Provider[] | undefined;
  const accountIds = c.req.query('accountIds')?.split(',').filter(Boolean);
  const roles = c.req.query('roles')?.split(',').filter(Boolean) as MessageRole[] | undefined;
  const dateFrom = c.req.query('dateFrom') ?? undefined;
  const dateTo = c.req.query('dateTo') ?? undefined;
  const collectionId = c.req.query('collectionId') ?? undefined;
  const limit = Number(c.req.query('limit') ?? '20');
  const offset = Number(c.req.query('offset') ?? '0');

  if (!q.trim()) {
    return c.json({ query: { q, mode }, total: 0, results: [], tookMs: 0 });
  }

  const response = await runSearch(c.env, {
    q,
    mode,
    filters: { providers, accountIds, roles, dateFrom, dateTo, collectionId },
    limit,
    offset,
  });

  return c.json(response);
});

export default search;
