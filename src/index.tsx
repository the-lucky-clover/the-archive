import { Hono } from 'hono';
import { serveStatic } from 'hono/cloudflare-workers';
import { cors } from 'hono/cors';
import type { AppEnv } from './types';
import { authMiddleware, requireAuth } from './lib/auth';

import authRoutes from './routes/auth';
import accountsRoutes from './routes/accounts';
import ingestRoutes from './routes/ingest';
import syncRoutes, { agentSync } from './routes/sync';
import conversationsRoutes from './routes/conversations';
import searchRoutes from './routes/search';
import collectionsRoutes from './routes/collections';
import exportRoutes from './routes/exportRoutes';
import statsRoutes from './routes/stats';

const app = new Hono<AppEnv>();

app.use('/api/*', cors({ origin: '*', credentials: false }));
app.use('*', authMiddleware);

// Static assets
app.use('/static/*', serveStatic({ root: './public' }));

// -- Public / auth-bootstrap routes ------------------------------------------------
app.route('/api/auth', authRoutes);

// -- Ingest & agent-facing sync routes (own token auth, not session auth) --------
app.route('/api/ingest', ingestRoutes);
app.route('/api/sync/agent', agentSync);

// -- Health check (must be registered before the /api catch-all mount below) -------
app.get('/api/health', (c) => c.json({ ok: true, service: 'the-archive', time: new Date().toISOString() }));

// -- Owner-session-protected routes -------------------------------------------------
const protectedApi = new Hono<AppEnv>();
protectedApi.use('*', requireAuth);
protectedApi.route('/accounts', accountsRoutes);
protectedApi.route('/conversations', conversationsRoutes);
protectedApi.route('/search', searchRoutes);
protectedApi.route('/collections', collectionsRoutes);
protectedApi.route('/export', exportRoutes);
protectedApi.route('/stats', statsRoutes);
protectedApi.route('/sync', syncRoutes);
app.route('/api', protectedApi);

// Shared-link import: reachable without a real account, but we still want it
// gated behind ownership (only the owner should be able to add data), so it
// lives in protectedApi under /conversations — no change needed here.

// -- Frontend SPA shell ---------------------------------------------------------------
const APP_HTML = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>THE ARCHIVE — your entire AI history, searchable</title>
  <meta name="description" content="A privacy-first personal search engine for every conversation you've ever had with any AI." />
  <script src="https://cdn.tailwindcss.com"></script>
  <link href="https://cdn.jsdelivr.net/npm/@fortawesome/fontawesome-free@6.4.0/css/all.min.css" rel="stylesheet" />
  <link href="/static/style.css" rel="stylesheet" />
  <script>
    tailwind.config = {
      theme: {
        extend: {
          colors: {
            ink: '#0b0d12',
            panel: '#12151c',
            panel2: '#171b24',
            accent: '#7c5cff',
            accent2: '#22d3ee',
          },
          fontFamily: {
            sans: ['Inter', 'ui-sans-serif', 'system-ui'],
            mono: ['JetBrains Mono', 'ui-monospace', 'SFMono-Regular'],
          }
        }
      }
    }
  </script>
</head>
<body class="bg-ink text-slate-200 font-sans antialiased">
  <div id="app"></div>
  <script src="/static/js/api.js"></script>
  <script src="/static/js/store.js"></script>
  <script src="/static/js/components.js"></script>
  <script src="/static/js/views.js"></script>
  <script src="/static/js/app.js"></script>
</body>
</html>`;

app.get('*', (c) => {
  // Never intercept API routes that fell through to 404 above this point.
  if (c.req.path.startsWith('/api/')) return c.notFound();
  return c.html(APP_HTML);
});

export default app;
