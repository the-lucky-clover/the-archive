-- THE ARCHIVE — Initial schema
-- SQLite / Cloudflare D1. All timestamps are ISO-8601 TEXT (UTC).
-- Provenance is sacred: every message/conversation row carries full
-- Provider -> Account -> ProviderConversationId -> Timestamp lineage.

PRAGMA foreign_keys = ON;

-- ---------------------------------------------------------------------------
-- Owner / single-tenant auth. THE ARCHIVE is personal-only: one owner,
-- passphrase-derived key wraps the credential-encryption master key.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS owner (
  id INTEGER PRIMARY KEY CHECK (id = 1),      -- singleton row
  passphrase_hash TEXT NOT NULL,              -- PBKDF2/scrypt hash for login
  passphrase_salt TEXT NOT NULL,
  wrapped_master_key TEXT NOT NULL,           -- master AES key, wrapped by passphrase-derived key
  wrap_iv TEXT NOT NULL,
  onboarding_completed_at TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE IF NOT EXISTS sessions (
  id TEXT PRIMARY KEY,               -- session token (hashed) id
  token_hash TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  expires_at TEXT NOT NULL
);

-- ---------------------------------------------------------------------------
-- Accounts — one row per connected provider identity. Multiple accounts per
-- provider are first class.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS accounts (
  id TEXT PRIMARY KEY,
  provider TEXT NOT NULL,
  label TEXT NOT NULL,
  connection_state TEXT NOT NULL DEFAULT 'NOT_CONNECTED',
  last_sync TEXT,
  last_attempt TEXT,
  credentials_ciphertext TEXT,
  credentials_iv TEXT,
  credentials_key_version INTEGER,
  credentials_alg TEXT,
  provider_identity_label TEXT,
  last_error TEXT,
  retry_after TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE INDEX IF NOT EXISTS idx_accounts_provider ON accounts(provider);
CREATE INDEX IF NOT EXISTS idx_accounts_state ON accounts(connection_state);

-- ---------------------------------------------------------------------------
-- Conversations
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS conversations (
  id TEXT PRIMARY KEY,
  provider TEXT NOT NULL,
  account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  provider_conversation_id TEXT NOT NULL,
  title TEXT NOT NULL DEFAULT '(untitled)',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  participants TEXT NOT NULL DEFAULT '[]',      -- JSON array
  urls TEXT NOT NULL DEFAULT '[]',               -- JSON array
  topics TEXT NOT NULL DEFAULT '[]',             -- JSON array
  source_metadata TEXT NOT NULL DEFAULT '{}',    -- JSON object
  original_provider_data TEXT,                   -- JSON, raw payload for audit
  content_hash TEXT NOT NULL,                    -- for dedupe/change detection
  message_count INTEGER NOT NULL DEFAULT 0,
  ingested_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  UNIQUE(provider, account_id, provider_conversation_id)
);

CREATE INDEX IF NOT EXISTS idx_conv_provider ON conversations(provider);
CREATE INDEX IF NOT EXISTS idx_conv_account ON conversations(account_id);
CREATE INDEX IF NOT EXISTS idx_conv_updated ON conversations(updated_at);
CREATE INDEX IF NOT EXISTS idx_conv_hash ON conversations(content_hash);

-- ---------------------------------------------------------------------------
-- Messages
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS messages (
  id TEXT PRIMARY KEY,
  conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  role TEXT NOT NULL,
  content TEXT NOT NULL,
  timestamp TEXT NOT NULL,
  seq INTEGER NOT NULL DEFAULT 0,                 -- order within conversation
  citations TEXT NOT NULL DEFAULT '[]',           -- JSON array
  metadata TEXT NOT NULL DEFAULT '{}',            -- JSON object
  content_hash TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_msg_conversation ON messages(conversation_id, seq);
CREATE INDEX IF NOT EXISTS idx_msg_timestamp ON messages(timestamp);
CREATE INDEX IF NOT EXISTS idx_msg_hash ON messages(content_hash);

-- Full text search over message content (lexical search: exact words/phrases/IDs).
-- Standalone contentful FTS5 table (D1 does not support external-content
-- triggers well with TEXT primary keys), message_id/conversation_id kept as
-- unindexed columns to map hits back to canonical rows.
CREATE VIRTUAL TABLE IF NOT EXISTS messages_fts USING fts5(
  message_id UNINDEXED,
  conversation_id UNINDEXED,
  content,
  title,
  tokenize = 'porter unicode61'
);

-- ---------------------------------------------------------------------------
-- Attachments
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS attachments (
  id TEXT PRIMARY KEY,
  conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  message_id TEXT REFERENCES messages(id) ON DELETE CASCADE,
  filename TEXT NOT NULL,
  mime_type TEXT,
  size INTEGER,
  storage_key TEXT,        -- R2 object key once downloaded
  source_url TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE INDEX IF NOT EXISTS idx_attach_conv ON attachments(conversation_id);

-- ---------------------------------------------------------------------------
-- Embeddings index (metadata; actual vectors live in Vectorize)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS embeddings (
  id TEXT PRIMARY KEY,                -- matches Vectorize vector id
  conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  message_id TEXT REFERENCES messages(id) ON DELETE CASCADE,
  chunk_index INTEGER NOT NULL DEFAULT 0,
  chunk_text TEXT NOT NULL,
  model TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE INDEX IF NOT EXISTS idx_emb_conv ON embeddings(conversation_id);
CREATE INDEX IF NOT EXISTS idx_emb_msg ON embeddings(message_id);

-- ---------------------------------------------------------------------------
-- Acquisition ledger — no silent failures. Every connector action is logged.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS ledger (
  id TEXT PRIMARY KEY,
  timestamp TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  provider TEXT NOT NULL,
  account_id TEXT NOT NULL,
  conversation_id TEXT,
  provider_conversation_id TEXT,
  event_type TEXT NOT NULL,
  status TEXT NOT NULL,
  detail TEXT,
  content_hash TEXT
);

CREATE INDEX IF NOT EXISTS idx_ledger_account ON ledger(account_id, timestamp);
CREATE INDEX IF NOT EXISTS idx_ledger_conv ON ledger(conversation_id);
CREATE INDEX IF NOT EXISTS idx_ledger_type ON ledger(event_type, status);

-- ---------------------------------------------------------------------------
-- Sync jobs — explicit state machine, rate-aware
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS sync_jobs (
  id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  provider TEXT NOT NULL,
  state TEXT NOT NULL DEFAULT 'QUEUED',
  started_at TEXT,
  finished_at TEXT,
  conversations_discovered INTEGER NOT NULL DEFAULT 0,
  conversations_fetched INTEGER NOT NULL DEFAULT 0,
  conversations_failed INTEGER NOT NULL DEFAULT 0,
  last_cursor TEXT,
  error_detail TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE INDEX IF NOT EXISTS idx_syncjob_account ON sync_jobs(account_id, created_at);
CREATE INDEX IF NOT EXISTS idx_syncjob_state ON sync_jobs(state);

-- ---------------------------------------------------------------------------
-- Collections
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS collections (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  description TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE IF NOT EXISTS collection_items (
  id TEXT PRIMARY KEY,
  collection_id TEXT NOT NULL REFERENCES collections(id) ON DELETE CASCADE,
  conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  message_id TEXT REFERENCES messages(id) ON DELETE CASCADE,
  note TEXT,
  added_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  UNIQUE(collection_id, conversation_id, message_id)
);

CREATE INDEX IF NOT EXISTS idx_collitem_coll ON collection_items(collection_id);
CREATE INDEX IF NOT EXISTS idx_collitem_conv ON collection_items(conversation_id);
