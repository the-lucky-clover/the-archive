/**
 * Connector base layer — Worker (cloud) side.
 * ============================================
 * IMPORTANT ARCHITECTURAL NOTE:
 * Cloudflare Workers cannot run a browser (no child_process, no persistent
 * runtime, 10-30ms CPU/request budget). The "isolated browser profile,
 * human-in-the-loop" acquisition described in the product spec is executed
 * by the LOCAL SYNC AGENT (see /sync-agent), a Node + Playwright companion
 * app that runs on the user's own machine, under the user's own control.
 *
 * The Worker-side "connector" objects below are the CLOUD counterpart of
 * that contract. Their job is:
 *   1. Track per-account connection state & auth requirements.
 *   2. Accept normalized Conversation payloads POSTed by the Sync Agent
 *      (ingest endpoint) — never accept raw provider passwords.
 *   3. Reconstruct conversations from PUBLIC share links directly from the
 *      Worker, since that requires no authentication at all (getSharedConversation).
 *   4. Expose provider capability metadata to the frontend (which auth flow,
 *      whether share-link import is supported, rate-limit guidance).
 *
 * Every provider connector below implements this same shape so the
 * ingestion pipeline, sync engine, and UI can treat all 7 providers
 * uniformly.
 */

import type { Conversation, Provider } from '../../shared/types';

export interface ProviderCapabilities {
  provider: Provider;
  displayName: string;
  /** how the Sync Agent authenticates: browser session cookie capture vs OAuth */
  authMethod: 'browser_session' | 'oauth';
  loginUrl: string;
  supportsSharedLinkImport: boolean;
  /** recommended minimum delay between discovery calls, ms (rate-aware sync) */
  minRequestIntervalMs: number;
  notes: string;
}

export interface CloudConnector {
  readonly provider: Provider;
  readonly capabilities: ProviderCapabilities;
  /**
   * Reconstruct a conversation from a public share URL. This is the one
   * operation the Worker can safely perform itself (no authenticated
   * session needed) since it's just fetching a public page.
   */
  getSharedConversation(shareUrl: string): Promise<Conversation | null>;
  /** Validate that a share URL actually belongs to this provider. */
  matchesShareUrl(url: string): boolean;
}

export const PROVIDER_CAPABILITIES: Record<Provider, ProviderCapabilities> = {
  chatgpt: {
    provider: 'chatgpt',
    displayName: 'ChatGPT',
    authMethod: 'browser_session',
    loginUrl: 'https://chatgpt.com/auth/login',
    supportsSharedLinkImport: true,
    minRequestIntervalMs: 1500,
    notes:
      'Sync Agent opens an isolated Chromium profile at chatgpt.com. You log in yourself (incl. MFA). The agent reads your own authenticated conversation list via the same in-session API your browser already uses — it never stores your password.',
  },
  claude: {
    provider: 'claude',
    displayName: 'Claude',
    authMethod: 'browser_session',
    loginUrl: 'https://claude.ai/login',
    supportsSharedLinkImport: true,
    minRequestIntervalMs: 1500,
    notes:
      'Sync Agent opens an isolated Chromium profile at claude.ai. You authenticate directly with Anthropic. Session cookies are captured only after your login succeeds.',
  },
  gemini: {
    provider: 'gemini',
    displayName: 'Google Gemini',
    authMethod: 'browser_session',
    loginUrl: 'https://gemini.google.com/app',
    supportsSharedLinkImport: true,
    minRequestIntervalMs: 2000,
    notes:
      'Sync Agent opens an isolated Chromium profile at gemini.google.com. Google login (incl. 2FA) happens in that visible window under your control.',
  },
  perplexity: {
    provider: 'perplexity',
    displayName: 'Perplexity',
    authMethod: 'browser_session',
    loginUrl: 'https://www.perplexity.ai/',
    supportsSharedLinkImport: true,
    minRequestIntervalMs: 1500,
    notes: 'Sync Agent opens an isolated Chromium profile at perplexity.ai for you to log in.',
  },
  grok: {
    provider: 'grok',
    displayName: 'Grok',
    authMethod: 'browser_session',
    loginUrl: 'https://grok.com/',
    supportsSharedLinkImport: false,
    minRequestIntervalMs: 2000,
    notes: 'Sync Agent opens an isolated Chromium profile at grok.com (or x.com/i/grok) for login.',
  },
  manus: {
    provider: 'manus',
    displayName: 'manus.im',
    authMethod: 'browser_session',
    loginUrl: 'https://manus.im/login',
    supportsSharedLinkImport: true,
    minRequestIntervalMs: 1500,
    notes: 'Sync Agent opens an isolated Chromium profile at manus.im for login.',
  },
  genspark: {
    provider: 'genspark',
    displayName: 'genspark.ai',
    authMethod: 'browser_session',
    loginUrl: 'https://www.genspark.ai/login',
    supportsSharedLinkImport: true,
    minRequestIntervalMs: 1500,
    notes: 'Sync Agent opens an isolated Chromium profile at genspark.ai for login.',
  },
};
