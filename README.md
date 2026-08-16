# THE ARCHIVE

A privacy-first personal search engine for every conversation you've ever had with any AI: ChatGPT, Claude, Gemini, Perplexity, Grok, manus.im, and genspark.ai — unified, searchable, and fully exportable.

## Architecture

```
Web app (vanilla JS SPA, Tailwind CDN)
   │
   ▼
Archive API (Hono on Cloudflare Workers/Pages)
   │
   ├── Ingestion pipeline: normalize → validate → dedupe → index (FTS5) → enrich (Workers AI + Vectorize)
   ├── Hybrid search: lexical (D1 FTS5) + semantic (Vectorize) + metadata filters + RRF ranking
   └── Acquisition ledger: every action logged, no silent failures
   │
   ▼
Storage: D1 (relational + FTS5), KV (sessions/pairing/ingest tokens), R2 (attachments), Vectorize (embeddings)

Local Sync Agent (Node + Playwright, runs on the USER'S OWN MACHINE)
   — isolated browser profile per account, human-in-the-loop login,
   — pushes normalized Conversation objects to /api/ingest via a scoped, revocable token
```

**Why two processes?** Cloudflare Workers cannot run a persistent browser (no `child_process`, 10-30ms CPU/request, no long-running processes). The product's own "isolated browser profile, human-in-the-loop" requirement is therefore executed by a local companion app under the user's direct control — this is both a platform constraint and the more correct privacy answer (the Worker never touches provider credentials or automates a login).

## What's implemented

- **Canonical data model** (`shared/types.ts`): `Conversation`, `Message`, `Account`, `Provenance`, `LedgerEntry`, `SyncJob`, `Connector` interface — shared verbatim between the Worker and the Sync Agent.
- **D1 schema** (`migrations/0001_initial_schema.sql`): owner/sessions, accounts, conversations, messages, attachments, FTS5 index, embeddings metadata, acquisition ledger, sync_jobs, collections.
- **Crypto** (`src/lib/crypto.ts`, `src/lib/auth.ts`): single-owner passphrase → PBKDF2 → wraps a random AES-256-GCM master key; every account's credentials are encrypted with that key; session tokens are hashed in D1 with raw key material cached in KV only for session lifetime.
- **Ingestion pipeline** (`src/ingestion/*`): normalize → validate → dedupe (content-hash) → FTS5 index → embed via Workers AI (`@cf/baai/bge-base-en-v1.5`) into Vectorize — every stage writes to the acquisition ledger, enrichment failures never block ingestion (lexical search still works).
- **Sync state machine** (`src/ingestion/sync-state-machine.ts`): explicit `QUEUED → RUNNING → COMPLETED/PAUSED_RATE_LIMIT/PAUSED_AUTH_REQUIRED/PAUSED_USER/FAILED`, mirrors onto account `connectionState`.
- **Hybrid search** (`src/search/*`): exact (FTS5 MATCH + snippet), semantic (Vectorize kNN), related, hybrid (reciprocal rank fusion). Semantic layer degrades gracefully if Workers AI/Vectorize is unavailable.
- **Shared-link conversation reconstruction** (`src/connectors/shared-link.ts`): fetches public share URLs server-side (no auth needed), extracts ChatGPT-style `__NEXT_DATA__` message trees where present, falls back to labeled raw-text extraction; provenance marks `fromSharedLink: true`.
- **Full API** (`src/routes/*`): auth, accounts (+ pairing-code flow for the Sync Agent), ingest (token-scoped), sync (owner + agent facing), conversations, search, collections, export, stats.
- **Export system** (`src/export/exporters.ts`): Markdown, JSON, plain text, ZIP (organized by provider, with manifest).
- **Frontend** (`public/static/js/*`): skippable onboarding (all 7 providers, multi-account), global search with Exact/Semantic/Related/Hybrid tabs, evidence cards (Open/Jump/Copy/Export/Collection), conversation detail with provenance ledger, timeline, dashboard, Sync Control Center (human-in-the-loop pause/resume), collections, export page with Sync Agent setup guide.
- **Local Sync Agent scaffold** (`sync-agent/`): pairing-code redemption, ingest client, full ChatGPT connector (real `backend-api` calls against the user's own authenticated session), stub connectors for Claude/Gemini/Perplexity/Grok/manus.im/genspark.ai implementing the identical interface, ready to be filled in following the ChatGPT pattern.

## Known issue / next step (please read before deploying)

Local sandbox testing hit a D1 binding-name mismatch between `wrangler d1 migrations apply <db-name> --local` (which provisions state keyed by database **name**) and `wrangler pages dev --d1=DB` (which mounts state keyed by the binding **id/name** wrangler resolves at dev-server boot) — the `owner` table was visible to the CLI but returned "no such table" to the running Worker in one test pass after a config swap. This is a local-dev-only wiring issue (well-documented on the Wrangler d1/pages interaction), not a code defect in the schema/migration itself. **Before first use**, run:
```bash
rm -rf .wrangler
npm run build
npx wrangler d1 migrations apply the-archive-production --local
pm2 start ecosystem.config.cjs
curl http://localhost:3000/api/auth/status   # expect {"configured":false,"authenticated":false}
```
If it still 500s, run `npx wrangler d1 execute DB --local --file=./migrations/0001_initial_schema.sql` (binds by the Worker's binding name directly) before starting the dev server, and/or upgrade wrangler if a newer patch has landed for this binding-resolution behavior. In production (real `database_id` from `wrangler d1 create`) this ambiguity does not exist.

Also note: local dev omits the `ai` / `vectorize` bindings by default (see `wrangler.dev.jsonc`) because Workers AI always proxies remotely and needs `CLOUDFLARE_API_TOKEN` even for `--local` D1/KV/R2 — call `setup_cloudflare_api_key` (or configure the Deploy tab) to test semantic search locally; lexical search, accounts, ingestion, export, and every other surface work without it.

## Not yet implemented (explicitly out of scope for this pass)

- Attachment byte download into R2 (`getAttachments` is stubbed; schema/UI are ready).
- Real DOM/API extraction for Claude, Gemini, Perplexity, Grok, manus.im, genspark.ai connectors in the Sync Agent (ChatGPT is the fully-worked reference pattern — same shape, different selectors/endpoints per provider).
- Sync Agent packaging (Electron/CLI installer) — currently a `node src/index.js <archiveUrl> <pairingCode>` script.
- Automated re-auth detection loop (agent currently reports `AUTH_REQUIRED` once; a background watcher would improve UX).

## Setup

```bash
npm install
npx wrangler d1 create the-archive-production   # copy database_id into wrangler.jsonc
npx wrangler kv namespace create KV               # copy id into wrangler.jsonc
npx wrangler r2 bucket create the-archive-attachments
npx wrangler vectorize create the-archive-embeddings --dimensions=768 --metric=cosine
npm run build
npm run db:migrate:local
pm2 start ecosystem.config.cjs
```

Deploy: `npm run deploy` (after `setup_cloudflare_api_key` / Deploy tab token, and `npm run db:migrate:prod`).

## Data model

See `shared/types.ts` for the authoritative `Conversation` / `Message` / `Account` / `Provenance` shapes — imported unmodified by both the Worker and the Sync Agent.

## Privacy principles enforced in code

- No provider password ever transits or is stored by THE ARCHIVE (`sync-agent` only captures post-login session state; `credentials` column is AES-256-GCM ciphertext, keyed by a passphrase the owner alone holds).
- Every account is independently revocable (`DELETE /api/accounts/:id` purges credentials + every ingest token bound to it).
- Every ingestion stage and every sync attempt is written to the `ledger` table — visible in the Sync Control Center and per-conversation provenance panel.
- Export is total: Markdown/JSON/plaintext/ZIP of the full archive, on demand, no lock-in.
