/**
 * THE ARCHIVE — Sync Agent (local companion app)
 * ===============================================
 * Runs on the user's own machine. Implements the human-in-the-loop browser
 * connector described in the product spec: isolated Playwright profile per
 * connected account, the user authenticates themselves (incl. MFA/CAPTCHA),
 * the agent reads the resulting authenticated session and pushes normalized
 * Conversation objects to the Archive's /api/ingest endpoint using a scoped,
 * revocable ingest token obtained via the pairing-code flow.
 *
 * STATUS: scaffold. The pairing/ingest wiring and one working reference
 * connector (ChatGPT) are implemented; Claude/Gemini/Perplexity/Grok/
 * manus.im/genspark.ai connectors are stubbed with the same interface,
 * ready to be filled in with provider-specific DOM/API extraction — see
 * connectors/chatgpt.js for the pattern to replicate.
 *
 * Usage:
 *   cd sync-agent && npm install && node src/index.js <archiveUrl> <pairingCode>
 */

import { chromium } from 'playwright';
import { getConnector } from './connectors/index.js';
import { redeemPairingCode, reportAuth, ingestConversation, createSyncJob, transitionSyncJob } from './lib/archiveClient.js';

async function main() {
  const [archiveUrl, pairingCode] = process.argv.slice(2);
  if (!archiveUrl || !pairingCode) {
    console.error('Usage: node src/index.js <archiveUrl> <pairingCode>');
    process.exit(1);
  }

  console.log('[SyncAgent] Redeeming pairing code with THE ARCHIVE...');
  const { ingestToken, accountId, provider } = await redeemPairingCode(archiveUrl, pairingCode);
  console.log(`[SyncAgent] Paired. accountId=${accountId} provider=${provider}`);

  const connector = getConnector(provider);

  // Isolated persistent browser profile — one per account, never shared.
  const userDataDir = `.profiles/${accountId}`;
  console.log('[SyncAgent] Launching isolated browser profile. Please log in yourself (MFA/CAPTCHA is fine).');
  const context = await chromium.launchPersistentContext(userDataDir, {
    headless: false, // MUST be visible — human-in-the-loop, user can take control at any time
  });
  const page = await context.newPage();

  try {
    const authResult = await connector.authenticate(page);
    if (!authResult.success) {
      console.error('[SyncAgent] Authentication was not completed:', authResult.error);
      await reportAuth(archiveUrl, ingestToken, accountId, { state: 'AUTH_REQUIRED', detail: authResult.error });
      return;
    }
    console.log(`[SyncAgent] Authenticated as: ${authResult.identityLabel || '(unknown identity)'}`);
    await reportAuth(archiveUrl, ingestToken, accountId, { identityLabel: authResult.identityLabel });

    const job = await createSyncJob(archiveUrl, ingestToken);
    await transitionSyncJob(archiveUrl, ingestToken, job.id, { toState: 'RUNNING' });

    let cursor = null;
    let discovered = 0;
    let fetched = 0;
    let failed = 0;

    do {
      // Rate-aware: respect the provider's recommended minimum interval.
      const { refs, nextCursor, rateLimited } = await connector.discoverConversations(page, cursor);
      if (rateLimited) {
        console.warn('[SyncAgent] Provider signaled rate limiting. Pausing sync.');
        await transitionSyncJob(archiveUrl, ingestToken, job.id, {
          toState: 'PAUSED_RATE_LIMIT',
          conversationsDiscovered: discovered,
          conversationsFetched: fetched,
          conversationsFailed: failed,
        });
        break;
      }

      discovered += refs.length;
      for (const ref of refs) {
        try {
          const conversation = await connector.getConversation(page, ref.providerConversationId);
          await ingestConversation(archiveUrl, ingestToken, conversation);
          fetched++;
        } catch (err) {
          console.error(`[SyncAgent] Failed to fetch/ingest ${ref.providerConversationId}:`, err.message);
          failed++;
        }
        await sleep(connector.minRequestIntervalMs || 1500); // never hammer the provider
      }

      cursor = nextCursor;
    } while (cursor);

    await transitionSyncJob(archiveUrl, ingestToken, job.id, {
      toState: 'COMPLETED',
      conversationsDiscovered: discovered,
      conversationsFetched: fetched,
      conversationsFailed: failed,
    });
    console.log(`[SyncAgent] Sync complete. Discovered=${discovered} Fetched=${fetched} Failed=${failed}`);
  } finally {
    // Leave the isolated profile in place (so the session persists for next
    // sync) but close the browser window.
    await context.close();
  }
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

main().catch((err) => {
  console.error('[SyncAgent] Fatal error:', err);
  process.exit(1);
});
