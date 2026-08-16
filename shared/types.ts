/**
 * THE ARCHIVE — Canonical Data Model
 * ==================================
 * This file is the single source of truth for the universal conversation
 * model. It is imported by BOTH the Cloudflare Worker (Archive API) and the
 * local Sync Agent (Node + Playwright companion) so that a Conversation,
 * Message, or Account is byte-identical on every side of the system.
 *
 * DO NOT fork this file. If a provider needs extra fields, put them in
 * `sourceMetadata` / `originalProviderData`, never as ad-hoc top level keys.
 */

// ---------------------------------------------------------------------------
// Providers
// ---------------------------------------------------------------------------

export const PROVIDERS = [
  'chatgpt',
  'claude',
  'gemini',
  'perplexity',
  'grok',
  'manus',
  'genspark',
] as const;

export type Provider = (typeof PROVIDERS)[number];

export const PROVIDER_LABELS: Record<Provider, string> = {
  chatgpt: 'ChatGPT',
  claude: 'Claude',
  gemini: 'Google Gemini',
  perplexity: 'Perplexity',
  grok: 'Grok',
  manus: 'manus.im',
  genspark: 'genspark.ai',
};

// ---------------------------------------------------------------------------
// Account — one connected identity for a provider. Multiple accounts per
// provider are first class (Personal / Work / Alt / ...).
// ---------------------------------------------------------------------------

export type ConnectionState =
  | 'NOT_CONNECTED'
  | 'CONNECTING'          // human-in-the-loop browser session open, awaiting login
  | 'AUTH_REQUIRED'       // token expired / revoked, needs re-auth
  | 'SYNCED'              // last sync completed successfully, idle
  | 'SYNCING'             // sync in progress right now
  | 'RATE_LIMITED'        // backing off due to provider rate limiting
  | 'PAUSED'              // user paused sync manually
  | 'ERROR'               // last sync failed with a non-auth error
  | 'DISCONNECTED';       // user explicitly disconnected, credentials purged

export interface EncryptedCredential {
  /** AES-GCM ciphertext, base64 */
  ciphertext: string;
  /** AES-GCM IV, base64 */
  iv: string;
  /** key id / version used to encrypt, for rotation */
  keyVersion: number;
  /** algorithm identifier, e.g. "AES-GCM-256" */
  alg: string;
}

export interface Account {
  id: string;
  provider: Provider;
  /** user-facing label: "Personal", "Work", "Alt #2", etc. */
  label: string;
  connectionState: ConnectionState;
  /** ISO-8601 timestamp of last completed sync, or null */
  lastSync: string | null;
  /** ISO-8601 timestamp of last sync attempt (success or fail) */
  lastAttempt: string | null;
  /**
   * Encrypted OAuth tokens / session cookies ONLY. Never a raw provider
   * password. This field never leaves the server unencrypted and is never
   * returned to the frontend.
   */
  credentials: EncryptedCredential | null;
  /** free-form provider-reported identity, e.g. email/handle, for display only */
  providerIdentityLabel: string | null;
  createdAt: string;
  updatedAt: string;
  /** error detail from the last failed sync attempt, if any */
  lastError: string | null;
  /** rate-limit backoff: earliest ISO timestamp we may retry */
  retryAfter: string | null;
}

// ---------------------------------------------------------------------------
// Message
// ---------------------------------------------------------------------------

export type MessageRole = 'user' | 'assistant' | 'system' | 'tool';

export interface Attachment {
  id: string;
  filename: string;
  mimeType: string;
  /** size in bytes, if known */
  size: number | null;
  /** R2 object key once downloaded, or null if not yet fetched */
  storageKey: string | null;
  /** original provider URL (may expire) */
  sourceUrl: string | null;
}

export interface Citation {
  id: string;
  title: string | null;
  url: string | null;
  snippet: string | null;
}

export interface Message {
  id: string;
  role: MessageRole;
  content: string;
  /** ISO-8601 */
  timestamp: string;
  attachments: Attachment[];
  citations: Citation[];
  metadata: Record<string, unknown>;
}

// ---------------------------------------------------------------------------
// Conversation
// ---------------------------------------------------------------------------

export interface SourceMetadata {
  /** URL of the conversation on the provider's site, if applicable */
  providerUrl: string | null;
  /** true if this conversation was reconstructed from a public share link */
  fromSharedLink: boolean;
  /** the share link itself, if applicable */
  sharedLinkUrl: string | null;
  /** model name reported by the provider, e.g. "gpt-4o", "claude-opus-4" */
  model: string | null;
  /** free-form tags reported by provider (e.g. "project", "gizmo") */
  tags: string[];
}

export interface Conversation {
  id: string;
  provider: Provider;
  accountId: string;
  /** the ID as known to the provider — required for provenance + dedupe */
  providerConversationId: string;
  title: string;
  createdAt: string;
  updatedAt: string;
  participants: string[];
  messages: Message[];
  files: Attachment[];
  urls: string[];
  topics: string[];
  /** vector embedding ids stored in Vectorize, one per indexed chunk */
  embeddings: string[];
  sourceMetadata: SourceMetadata;
  /** raw payload exactly as received from the provider/connector, for audit */
  originalProviderData: unknown;
}

// ---------------------------------------------------------------------------
// Provenance & Acquisition Ledger
// ---------------------------------------------------------------------------

export type LedgerEventType =
  | 'DISCOVERY'      // connector found a conversation reference
  | 'FETCH'          // connector fetched full conversation content
  | 'NORMALIZE'
  | 'VALIDATE'
  | 'DEDUPE'
  | 'INDEX'
  | 'ENRICH'
  | 'ERROR'
  | 'SKIP';

export type LedgerStatus = 'SUCCESS' | 'FAILURE' | 'SKIPPED';

export interface LedgerEntry {
  id: string;
  timestamp: string;
  provider: Provider;
  accountId: string;
  conversationId: string | null;
  providerConversationId: string | null;
  eventType: LedgerEventType;
  status: LedgerStatus;
  detail: string | null;
  /** hash of the fetched content at this stage, for tamper/change detection */
  contentHash: string | null;
}

// ---------------------------------------------------------------------------
// Provenance pointer — every fact surfaced in the UI carries this
// ---------------------------------------------------------------------------

export interface Provenance {
  provider: Provider;
  accountId: string;
  accountLabel: string;
  conversationId: string;
  providerConversationId: string;
  messageId: string | null;
  timestamp: string;
  providerUrl: string | null;
}

// ---------------------------------------------------------------------------
// Search
// ---------------------------------------------------------------------------

export type SearchMode = 'exact' | 'semantic' | 'related' | 'hybrid';

export interface SearchFilters {
  providers?: Provider[];
  accountIds?: string[];
  dateFrom?: string;
  dateTo?: string;
  hasAttachments?: boolean;
  roles?: MessageRole[];
  collectionId?: string;
}

export interface SearchQuery {
  q: string;
  mode: SearchMode;
  filters?: SearchFilters;
  limit?: number;
  offset?: number;
}

export interface SearchResultItem {
  messageId: string;
  conversationId: string;
  provider: Provider;
  accountId: string;
  accountLabel: string;
  title: string;
  snippet: string;
  role: MessageRole;
  timestamp: string;
  score: number;
  matchType: 'lexical' | 'semantic' | 'both';
  provenance: Provenance;
}

export interface SearchResponse {
  query: SearchQuery;
  total: number;
  results: SearchResultItem[];
  tookMs: number;
}

// ---------------------------------------------------------------------------
// Collections
// ---------------------------------------------------------------------------

export interface Collection {
  id: string;
  name: string;
  description: string | null;
  createdAt: string;
  updatedAt: string;
  itemCount: number;
}

export interface CollectionItem {
  id: string;
  collectionId: string;
  conversationId: string;
  messageId: string | null;
  note: string | null;
  addedAt: string;
}

// ---------------------------------------------------------------------------
// Sync jobs / state machine
// ---------------------------------------------------------------------------

export type SyncJobState =
  | 'QUEUED'
  | 'RUNNING'
  | 'PAUSED_RATE_LIMIT'
  | 'PAUSED_AUTH_REQUIRED'
  | 'PAUSED_USER'
  | 'COMPLETED'
  | 'FAILED';

export interface SyncJob {
  id: string;
  accountId: string;
  provider: Provider;
  state: SyncJobState;
  startedAt: string | null;
  finishedAt: string | null;
  conversationsDiscovered: number;
  conversationsFetched: number;
  conversationsFailed: number;
  lastCursor: string | null;
  errorDetail: string | null;
  createdAt: string;
  updatedAt: string;
}

// ---------------------------------------------------------------------------
// Connector interface contract (implemented per-provider in the Sync Agent;
// mirrored here as a TS interface so both sides agree on shape/semantics)
// ---------------------------------------------------------------------------

export interface ConnectorAuthResult {
  success: boolean;
  connectionState: ConnectionState;
  identityLabel?: string;
  error?: string;
}

export interface ConversationRef {
  providerConversationId: string;
  title: string;
  updatedAt: string;
  /** opaque cursor/hash the connector uses to detect changes cheaply */
  changeToken: string | null;
}

export interface DiscoverResult {
  refs: ConversationRef[];
  nextCursor: string | null;
  rateLimited: boolean;
}

/**
 * Every provider connector (ChatGPT, Claude, Gemini, Perplexity, Grok,
 * manus.im, genspark.ai, ...future) implements this exact contract.
 */
export interface Connector {
  readonly provider: Provider;

  /** Launch (or resume) an isolated browser profile session for this account. */
  authenticate(accountId: string): Promise<ConnectorAuthResult>;

  /** List conversation refs (paged), cheapest possible call. */
  discoverConversations(accountId: string, cursor?: string | null): Promise<DiscoverResult>;

  /** Fetch one full conversation (metadata + all messages). */
  getConversation(accountId: string, providerConversationId: string): Promise<Conversation>;

  /** Fetch messages for a conversation if not already included by getConversation. */
  getMessages(accountId: string, providerConversationId: string): Promise<Message[]>;

  /** Download attachment bytes for storage in R2. */
  getAttachments(accountId: string, attachment: Attachment): Promise<ArrayBuffer | null>;

  /** Reconstruct a conversation from a public share link (no auth required). */
  getSharedConversation(shareUrl: string): Promise<Conversation | null>;

  /** Cheap check: did anything change since `changeToken`? */
  detectChanges(accountId: string, ref: ConversationRef): Promise<boolean>;

  /** Revoke local session/tokens, purge credentials. */
  disconnect(accountId: string): Promise<void>;
}

// ---------------------------------------------------------------------------
// Export
// ---------------------------------------------------------------------------

export type ExportFormat = 'markdown' | 'json' | 'plaintext' | 'zip';

export interface ExportRequest {
  format: ExportFormat;
  conversationIds?: string[];
  collectionId?: string;
  providers?: Provider[];
  accountIds?: string[];
}

// ---------------------------------------------------------------------------
// Dashboard stats
// ---------------------------------------------------------------------------

export interface ProviderStat {
  provider: Provider;
  accountCount: number;
  conversationCount: number;
  messageCount: number;
  lastSync: string | null;
}

export interface DashboardStats {
  totalConversations: number;
  totalMessages: number;
  totalAccounts: number;
  totalAttachments: number;
  providerStats: ProviderStat[];
  recentActivity: LedgerEntry[];
  storageBytesUsed: number;
}
