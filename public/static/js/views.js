// THE ARCHIVE — views (one render function per screen)
const Views = {};

function mountShellAndGetRoot(activePath) {
  const app = document.getElementById('app');
  app.innerHTML = AppShell(activePath);
  document.getElementById('logout-btn')?.addEventListener('click', async () => {
    await Api.logout();
    Store.set({ authenticated: false });
    Router.navigate('/login');
  });
  return document.getElementById('view-root');
}

// ---------------------------------------------------------------------------
// AUTH: Setup (first run) / Login
// ---------------------------------------------------------------------------
Views.authGate = async function () {
  const app = document.getElementById('app');
  let status;
  try { status = await Api.authStatus(); } catch { status = { configured: false, authenticated: false }; }
  Store.set({ configured: status.configured, authenticated: status.authenticated });

  if (status.authenticated) {
    return Router.navigate(Store.state.onboardingDone ? '/dashboard' : '/onboarding');
  }

  const isSetup = !status.configured;
  app.innerHTML = `
    <div class="min-h-screen flex items-center justify-center px-4">
      <div class="w-full max-w-md fade-in">
        <div class="text-center mb-8">
          <div class="w-14 h-14 rounded-2xl glow-border mx-auto mb-4"><div class="w-full h-full rounded-[15px] bg-ink flex items-center justify-center"><i class="fa-solid fa-boxes-stacked text-2xl text-accent2"></i></div></div>
          <h1 class="text-3xl font-extrabold gradient-text">THE ARCHIVE</h1>
          <p class="text-slate-500 text-sm mt-2">A personal search engine for your entire AI history.</p>
        </div>
        <div class="card p-6">
          <h2 class="font-semibold text-slate-100 mb-1">${isSetup ? 'Create your archive passphrase' : 'Welcome back'}</h2>
          <p class="text-xs text-slate-500 mb-4">${isSetup
            ? 'This passphrase encrypts every credential at rest. It never leaves your archive and cannot be recovered if lost — write it down somewhere safe.'
            : 'Enter your passphrase to unlock your archive.'}</p>
          <form id="auth-form" class="space-y-3">
            <input type="password" id="passphrase" placeholder="Passphrase" minlength="8" required class="w-full rounded-lg px-3 py-2.5 text-sm" />
            ${isSetup ? '<input type="password" id="passphrase2" placeholder="Confirm passphrase" minlength="8" required class="w-full rounded-lg px-3 py-2.5 text-sm" />' : ''}
            <button type="submit" class="w-full bg-accent hover:bg-accent/80 transition text-white rounded-lg py-2.5 text-sm font-semibold">
              ${isSetup ? 'Create Archive' : 'Unlock Archive'}
            </button>
          </form>
          <p id="auth-error" class="text-red-400 text-xs mt-3 hidden"></p>
        </div>
        <p class="text-center text-[11px] text-slate-600 mt-6"><i class="fa-solid fa-lock"></i> Encrypted at rest &amp; in transit. No provider passwords are ever stored.</p>
      </div>
    </div>
  `;
  document.getElementById('auth-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const pass = document.getElementById('passphrase').value;
    const errEl = document.getElementById('auth-error');
    errEl.classList.add('hidden');
    try {
      if (isSetup) {
        const pass2 = document.getElementById('passphrase2').value;
        if (pass !== pass2) throw new Error('Passphrases do not match');
        await Api.setup(pass);
      } else {
        await Api.login(pass);
      }
      Store.set({ authenticated: true });
      Router.navigate(Store.state.onboardingDone ? '/dashboard' : '/onboarding');
    } catch (err) {
      errEl.textContent = err.message;
      errEl.classList.remove('hidden');
    }
  });
};

// ---------------------------------------------------------------------------
// ONBOARDING — skippable, all 7 providers, multi-account
// ---------------------------------------------------------------------------
Views.onboarding = async function () {
  const app = document.getElementById('app');
  const { providers } = await Api.listProviders();
  let { accounts } = await Api.listAccounts();

  function render() {
    app.innerHTML = `
      <div class="min-h-screen px-4 py-10">
        <div class="max-w-3xl mx-auto fade-in">
          <div class="flex items-center justify-between mb-8">
            <div>
              <h1 class="text-2xl font-extrabold text-white">Connect your AI accounts</h1>
              <p class="text-slate-500 text-sm mt-1">Connect zero, one, or many accounts per provider. You can always add more later.</p>
            </div>
            <button id="skip-btn" class="text-sm text-slate-400 hover:text-white">Skip for now <i class="fa-solid fa-arrow-right ml-1"></i></button>
          </div>
          <div class="grid sm:grid-cols-2 gap-4" id="provider-grid"></div>
          <div class="mt-8 flex justify-end">
            <button id="continue-btn" class="bg-accent hover:bg-accent/80 text-white rounded-lg px-6 py-2.5 text-sm font-semibold">
              Go to my archive <i class="fa-solid fa-arrow-right ml-1"></i>
            </button>
          </div>
        </div>
      </div>
    `;
    const grid = document.getElementById('provider-grid');
    grid.innerHTML = providers.map((p) => providerOnboardCard(p, accounts.filter((a) => a.provider === p.id))).join('');

    grid.querySelectorAll('[data-add-account]').forEach((btn) =>
      btn.addEventListener('click', () => addAccountFlow(btn.dataset.addAccount, render))
    );
    grid.querySelectorAll('[data-connect]').forEach((btn) =>
      btn.addEventListener('click', () => showPairingCode(btn.dataset.connect, render))
    );

    document.getElementById('skip-btn').addEventListener('click', finish);
    document.getElementById('continue-btn').addEventListener('click', finish);
  }

  function finish() {
    Store.markOnboardingDone();
    Router.navigate('/dashboard');
  }

  async function addAccountFlow(providerId, onDone) {
    const label = prompt('Label this account (e.g. "Personal", "Work", "Alt #2"):', 'Personal');
    if (!label) return;
    try {
      await Api.createAccount(providerId, label);
      accounts = (await Api.listAccounts()).accounts;
      onDone();
    } catch (e) { Toast(e.message, 'error'); }
  }

  render();
};

function providerOnboardCard(provider, providerAccounts) {
  const meta = PROVIDER_META[provider.id] || {};
  const accountsHtml = providerAccounts
    .map(
      (a) => `<div class="flex items-center justify-between text-xs bg-white/5 rounded-lg px-3 py-2 mt-2">
        <span class="text-slate-300">${escapeHtml(a.label)}</span>
        <div class="flex items-center gap-2">
          ${StateBadge(a.connectionState)}
          ${a.connectionState === 'NOT_CONNECTED' || a.connectionState === 'AUTH_REQUIRED'
            ? `<button data-connect="${a.id}" class="text-accent2 hover:underline">Connect</button>`
            : ''}
        </div>
      </div>`
    )
    .join('');

  return `
    <div class="card p-4">
      <div class="flex items-center justify-between mb-2">
        <div class="flex items-center gap-2">
          <i class="${meta.icon} text-lg" style="color:${meta.color}"></i>
          <span class="font-semibold text-slate-100">${meta.name}</span>
        </div>
        <button data-add-account="${provider.id}" class="text-xs text-accent2 hover:underline"><i class="fa-solid fa-plus"></i> Add account</button>
      </div>
      <p class="text-xs text-slate-500">${provider.capabilities.notes}</p>
      ${accountsHtml || '<p class="text-xs text-slate-600 mt-2 italic">No accounts connected yet.</p>'}
    </div>
  `;
}

async function showPairingCode(accountId, onDone) {
  try {
    const res = await Api.connectAccount(accountId);
    Modal({
      title: 'Human-in-the-loop connection',
      wide: true,
      bodyHtml: `
        <div class="space-y-4 text-sm">
          <p class="text-slate-400">${res.instructions}</p>
          <div class="text-center">
            <div class="text-xs text-slate-500 mb-1">Pairing code</div>
            <div class="font-mono text-2xl tracking-widest bg-black/30 rounded-lg py-3 select-all">${res.pairingCode}</div>
            <div class="text-xs text-slate-600 mt-1">Expires in 10 minutes</div>
          </div>
          <div class="card p-3 text-xs text-slate-400 space-y-1">
            <p><i class="fa-solid fa-download mr-1"></i> Don't have the Sync Agent yet? Download it from the <a href="#/export" class="text-accent2 underline">setup guide</a>.</p>
            <p><i class="fa-solid fa-shield-halved mr-1"></i> The Sync Agent opens an isolated browser profile. You log in yourself, including any MFA/CAPTCHA. THE ARCHIVE never sees your password.</p>
          </div>
        </div>
      `,
    });
    if (onDone) onDone();
  } catch (e) { Toast(e.message, 'error'); }
}

// ---------------------------------------------------------------------------
// DASHBOARD
// ---------------------------------------------------------------------------
Views.dashboard = async function () {
  const root = mountShellAndGetRoot('/dashboard');
  root.innerHTML = `<div class="flex justify-center py-20"><span class="spinner"></span></div>`;
  let stats;
  try { stats = await Api.dashboard(); } catch (e) { root.innerHTML = errorBlock(e); return; }

  root.innerHTML = `
    <div class="fade-in">
      <h1 class="text-2xl font-bold text-white mb-1">Dashboard</h1>
      <p class="text-slate-500 text-sm mb-6">Your entire AI history, at a glance.</p>

      <div class="grid grid-cols-2 md:grid-cols-4 gap-4 mb-8">
        ${statCard('Conversations', stats.totalConversations, 'fa-comments')}
        ${statCard('Messages', stats.totalMessages, 'fa-message')}
        ${statCard('Connected Accounts', stats.totalAccounts, 'fa-user-group')}
        ${statCard('Attachments', stats.totalAttachments, 'fa-paperclip')}
      </div>

      <div class="grid lg:grid-cols-3 gap-6">
        <div class="lg:col-span-2 card p-5">
          <h2 class="font-semibold text-slate-100 mb-4">Providers</h2>
          <div class="space-y-3">
            ${stats.providerStats.map(providerStatRow).join('')}
          </div>
        </div>
        <div class="card p-5">
          <h2 class="font-semibold text-slate-100 mb-4">Recent Activity <span class="text-xs text-slate-500 font-normal">(acquisition ledger)</span></h2>
          <div class="space-y-2 max-h-96 overflow-y-auto pr-1">
            ${stats.recentActivity.length ? stats.recentActivity.map(ledgerRow).join('') : emptyState('No activity yet.')}
          </div>
        </div>
      </div>
    </div>
  `;
};

function statCard(label, value, icon) {
  return `<div class="card p-4">
    <div class="flex items-center justify-between mb-2">
      <i class="fa-solid ${icon} text-accent2"></i>
    </div>
    <div class="text-2xl font-extrabold text-white">${value.toLocaleString()}</div>
    <div class="text-xs text-slate-500">${label}</div>
  </div>`;
}

function providerStatRow(p) {
  const meta = PROVIDER_META[p.provider] || {};
  return `<div class="flex items-center justify-between py-2 border-b border-[#1c212b] last:border-0">
    <div class="flex items-center gap-2">
      <i class="${meta.icon}" style="color:${meta.color}"></i>
      <span class="text-sm text-slate-200">${meta.name}</span>
    </div>
    <div class="flex items-center gap-4 text-xs text-slate-500">
      <span>${p.accountCount} acct${p.accountCount === 1 ? '' : 's'}</span>
      <span>${p.conversationCount} conv</span>
      <span>${p.messageCount} msgs</span>
      <span class="w-20 text-right">${fmtRelative(p.lastSync)}</span>
    </div>
  </div>`;
}

function ledgerRow(entry) {
  const statusColor = entry.status === 'FAILURE' ? 'text-red-400' : entry.status === 'SKIPPED' ? 'text-slate-500' : 'text-emerald-400';
  return `<div class="text-xs border-l-2 pl-2 ${entry.status === 'FAILURE' ? 'border-red-500' : 'border-[#2a3040]'}">
    <div class="flex items-center gap-1.5 flex-wrap">
      <span class="font-semibold ${statusColor}">${entry.eventType}</span>
      <span class="text-slate-600">${PROVIDER_META[entry.provider]?.name || entry.provider}</span>
      <span class="text-slate-700">${fmtRelative(entry.timestamp)}</span>
    </div>
    ${entry.detail ? `<div class="text-slate-500 truncate">${escapeHtml(entry.detail)}</div>` : ''}
  </div>`;
}

function emptyState(msg) {
  return `<div class="text-center py-10 text-slate-600 text-sm"><i class="fa-solid fa-inbox text-2xl mb-2 block"></i>${msg}</div>`;
}
function errorBlock(e) {
  return `<div class="card p-6 text-red-400 text-sm"><i class="fa-solid fa-triangle-exclamation mr-2"></i>${escapeHtml(e.message)}</div>`;
}

// ---------------------------------------------------------------------------
// SEARCH — Global search bar, Exact / Semantic / Related, evidence cards
// ---------------------------------------------------------------------------
Views.search = async function (params) {
  const root = mountShellAndGetRoot('/search');
  const { accounts } = await Api.listAccounts().catch(() => ({ accounts: [] }));

  const initialQuery = params.q || '';
  const initialMode = params.mode || 'hybrid';

  root.innerHTML = `
    <div class="fade-in">
      <h1 class="text-2xl font-bold text-white mb-1">Search your entire AI history</h1>
      <p class="text-slate-500 text-sm mb-6">Every conversation, every provider, every account — one search bar.</p>

      <div class="glow-border mb-4">
        <div class="bg-panel rounded-2xl p-2 flex items-center gap-2">
          <i class="fa-solid fa-magnifying-glass text-slate-500 ml-3"></i>
          <input id="search-input" type="search" value="${escapeHtml(initialQuery)}" placeholder='Search exact words, phrases, "quoted IDs", or describe an idea...'
            class="flex-1 bg-transparent border-0 focus:ring-0 text-slate-100 text-sm py-2" />
          <button id="search-btn" class="bg-accent hover:bg-accent/80 text-white text-sm font-medium rounded-xl px-4 py-2">Search</button>
        </div>
      </div>

      <div class="flex flex-wrap items-center gap-2 mb-6">
        <div class="flex bg-panel rounded-lg p-1 text-xs" id="mode-tabs">
          ${['exact', 'semantic', 'related', 'hybrid'].map((m) => `<button data-mode="${m}" class="px-3 py-1.5 rounded-md capitalize ${m === initialMode ? 'bg-accent text-white' : 'text-slate-400'}">${m}</button>`).join('')}
        </div>
        <div class="h-5 w-px bg-[#2a3040] mx-1"></div>
        <select id="filter-provider" class="text-xs rounded-lg px-2 py-1.5">
          <option value="">All providers</option>
          ${Object.entries(PROVIDER_META).map(([id, m]) => `<option value="${id}">${m.name}</option>`).join('')}
        </select>
        <select id="filter-account" class="text-xs rounded-lg px-2 py-1.5">
          <option value="">All accounts</option>
          ${accounts.map((a) => `<option value="${a.id}">${escapeHtml(a.label)} (${PROVIDER_META[a.provider]?.name})</option>`).join('')}
        </select>
        <input id="filter-from" type="date" class="text-xs rounded-lg px-2 py-1.5" title="From date" />
        <input id="filter-to" type="date" class="text-xs rounded-lg px-2 py-1.5" title="To date" />
      </div>

      <div id="search-meta" class="text-xs text-slate-600 mb-3"></div>
      <div id="search-results" class="space-y-3"></div>
    </div>
  `;

  let mode = initialMode;
  const input = document.getElementById('search-input');
  const resultsEl = document.getElementById('search-results');
  const metaEl = document.getElementById('search-meta');

  document.getElementById('mode-tabs').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-mode]');
    if (!btn) return;
    mode = btn.dataset.mode;
    document.querySelectorAll('#mode-tabs button').forEach((b) => b.classList.remove('bg-accent', 'text-white'));
    btn.classList.add('bg-accent', 'text-white');
    runSearch();
  });

  document.getElementById('search-btn').addEventListener('click', runSearch);
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter') runSearch(); });
  ['filter-provider', 'filter-account', 'filter-from', 'filter-to'].forEach((id) =>
    document.getElementById(id).addEventListener('change', runSearch)
  );

  async function runSearch() {
    const q = input.value.trim();
    Router.navigate(`/search?q=${encodeURIComponent(q)}&mode=${mode}`);
    if (!q) { resultsEl.innerHTML = emptyState('Type something to search your archive.'); metaEl.textContent = ''; return; }

    resultsEl.innerHTML = `<div class="flex justify-center py-16"><span class="spinner"></span></div>`;
    const provider = document.getElementById('filter-provider').value;
    const accountId = document.getElementById('filter-account').value;
    const dateFrom = document.getElementById('filter-from').value;
    const dateTo = document.getElementById('filter-to').value;

    try {
      const res = await Api.search({
        q, mode,
        ...(provider ? { providers: provider } : {}),
        ...(accountId ? { accountIds: accountId } : {}),
        ...(dateFrom ? { dateFrom: new Date(dateFrom).toISOString() } : {}),
        ...(dateTo ? { dateTo: new Date(dateTo).toISOString() } : {}),
        limit: 30,
      });
      metaEl.textContent = `${res.total} result${res.total === 1 ? '' : 's'} · ${res.tookMs}ms · mode: ${mode}`;
      resultsEl.innerHTML = res.results.length ? res.results.map(EvidenceCard).join('') : emptyState('No results. Try a different mode or broaden your filters.');
      bindEvidenceCardActions(resultsEl);
    } catch (e) {
      resultsEl.innerHTML = errorBlock(e);
    }
  }

  // Re-select mode tab UI state properly (in case initial mode !== hybrid)
  document.querySelectorAll('#mode-tabs button').forEach((b) => {
    b.classList.toggle('bg-accent', b.dataset.mode === mode);
    b.classList.toggle('text-white', b.dataset.mode === mode);
  });

  if (initialQuery) runSearch();
  else resultsEl.innerHTML = emptyState('Type something to search your archive.');
};

// ---------------------------------------------------------------------------
// CONVERSATION DETAIL (also used for "jump to message" + provenance)
// ---------------------------------------------------------------------------
Views.conversation = async function (params) {
  const root = mountShellAndGetRoot('/search'); // keep search highlighted since it's the primary entry
  root.innerHTML = `<div class="flex justify-center py-20"><span class="spinner"></span></div>`;
  let conv, provenance;
  try {
    [{ conversation: conv }, { entries: provenance }] = await Promise.all([
      Api.getConversation(params.id),
      Api.getProvenance(params.id),
    ]);
  } catch (e) { root.innerHTML = errorBlock(e); return; }

  const meta = PROVIDER_META[conv.provider] || {};

  root.innerHTML = `
    <div class="fade-in">
      <button onclick="history.back()" class="text-xs text-slate-500 hover:text-white mb-4"><i class="fa-solid fa-arrow-left mr-1"></i> Back</button>
      <div class="card p-5 mb-6">
        <div class="flex items-start justify-between gap-4 flex-wrap">
          <div>
            <div class="flex items-center gap-2 mb-2">${ProviderChip(conv.provider)}<span class="text-xs text-slate-500">${conv.sourceMetadata.fromSharedLink ? 'Imported from shared link' : 'Synced conversation'}</span></div>
            <h1 class="text-xl font-bold text-white">${escapeHtml(conv.title)}</h1>
            <div class="text-xs text-slate-500 mt-2 space-y-0.5">
              <div><i class="fa-solid fa-fingerprint mr-1"></i> Provider conversation ID: <span class="font-mono">${escapeHtml(conv.providerConversationId)}</span></div>
              <div><i class="fa-regular fa-clock mr-1"></i> Created ${fmtDate(conv.createdAt)} · Updated ${fmtDate(conv.updatedAt)}</div>
              ${conv.sourceMetadata.providerUrl ? `<div><i class="fa-solid fa-link mr-1"></i> <a href="${conv.sourceMetadata.providerUrl}" target="_blank" class="text-accent2 hover:underline">Original source</a></div>` : ''}
            </div>
          </div>
          <div class="flex gap-2">
            <button id="btn-export-md" class="text-xs card px-3 py-1.5 hover:border-accent"><i class="fa-solid fa-file-export mr-1"></i>Export .md</button>
            <button id="btn-collect" class="text-xs card px-3 py-1.5 hover:border-accent"><i class="fa-solid fa-bookmark mr-1"></i>Collection</button>
          </div>
        </div>
        ${conv.topics.length ? `<div class="flex flex-wrap gap-1.5 mt-4">${conv.topics.map((t) => `<span class="text-[10px] bg-white/5 rounded-full px-2 py-1 text-slate-400">#${escapeHtml(t)}</span>`).join('')}</div>` : ''}
      </div>

      <div class="space-y-4 mb-8" id="message-list">
        ${conv.messages.map(messageBubble).join('')}
      </div>

      <details class="card p-4">
        <summary class="cursor-pointer text-sm text-slate-300 font-medium"><i class="fa-solid fa-shield-halved mr-1 text-accent2"></i> Provenance ledger for this conversation</summary>
        <div class="mt-3 space-y-2">${provenance.length ? provenance.map(ledgerRow).join('') : emptyState('No ledger entries found.')}</div>
      </details>
    </div>
  `;

  document.getElementById('btn-export-md').addEventListener('click', async () => {
    try {
      const { blob, filename } = await Api.exportData({ format: 'markdown', conversationIds: [conv.id] });
      downloadBlob(blob, filename);
    } catch (e) { Toast(e.message, 'error'); }
  });
  document.getElementById('btn-collect').addEventListener('click', () => openAddToCollectionModal(conv.id, null));

  if (params.jump) {
    const target = document.querySelector(`[data-msg-id="${params.jump}"]`);
    if (target) { target.scrollIntoView({ behavior: 'smooth', block: 'center' }); target.classList.add('ring-2', 'ring-accent'); }
  }
};

function messageBubble(msg) {
  const isUser = msg.role === 'user';
  return `<div data-msg-id="${msg.id}" class="flex ${isUser ? 'justify-end' : 'justify-start'}">
    <div class="max-w-2xl ${isUser ? 'bg-accent/15 border-accent/30' : 'card'} border rounded-2xl px-4 py-3">
      <div class="text-[10px] uppercase tracking-wide text-slate-500 mb-1 flex items-center gap-2">
        <span>${msg.role}</span><span>·</span><span>${fmtDate(msg.timestamp)}</span>
      </div>
      <div class="text-sm text-slate-200 whitespace-pre-wrap leading-relaxed">${escapeHtml(msg.content)}</div>
      ${msg.citations?.length ? `<div class="mt-2 pt-2 border-t border-white/10 text-xs text-slate-400 space-y-1">${msg.citations.map((c) => `<div><i class="fa-solid fa-quote-left mr-1"></i><a href="${c.url || '#'}" target="_blank" class="text-accent2 hover:underline">${escapeHtml(c.title || c.url || 'source')}</a></div>`).join('')}</div>` : ''}
    </div>
  </div>`;
}

// ---------------------------------------------------------------------------
// TIMELINE
// ---------------------------------------------------------------------------
Views.timeline = async function () {
  const root = mountShellAndGetRoot('/timeline');
  root.innerHTML = `<div class="flex justify-center py-20"><span class="spinner"></span></div>`;
  let conversations;
  try { ({ conversations } = await Api.listConversations({ limit: 200 })); } catch (e) { root.innerHTML = errorBlock(e); return; }

  const groups = {};
  for (const c of conversations) {
    const day = new Date(c.updatedAt).toISOString().slice(0, 10);
    (groups[day] ??= []).push(c);
  }
  const days = Object.keys(groups).sort((a, b) => (a < b ? 1 : -1));

  root.innerHTML = `
    <div class="fade-in">
      <h1 class="text-2xl font-bold text-white mb-1">Timeline</h1>
      <p class="text-slate-500 text-sm mb-6">Every conversation across every provider, chronologically.</p>
      ${days.length ? days.map((day) => `
        <div class="mb-8">
          <div class="text-sm font-semibold text-slate-300 mb-3 sticky top-0 bg-ink/80 backdrop-blur py-1">${new Date(day).toLocaleDateString(undefined, { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' })}</div>
          <div class="pl-4 border-l-2 border-[#1c212b] space-y-3">
            ${groups[day].map(timelineItem).join('')}
          </div>
        </div>
      `).join('') : emptyState('No conversations yet. Connect a provider or import a shared link to get started.')}
    </div>
  `;
  root.querySelectorAll('[data-open-conv]').forEach((el) => el.addEventListener('click', () => Router.navigate(`/conversation/${el.dataset.openConv}`)));
};

function timelineItem(c) {
  const meta = PROVIDER_META[c.provider] || {};
  return `<div data-open-conv="${c.id}" class="card p-3 cursor-pointer hover:border-accent/50 transition">
    <div class="flex items-center gap-2 text-xs text-slate-500 mb-1">
      <i class="${meta.icon}" style="color:${meta.color}"></i>${meta.name}
      <span>· ${new Date(c.updatedAt).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })}</span>
    </div>
    <div class="text-sm text-slate-200 font-medium truncate">${escapeHtml(c.title)}</div>
  </div>`;
}

// ---------------------------------------------------------------------------
// COLLECTIONS
// ---------------------------------------------------------------------------
Views.collections = async function () {
  const root = mountShellAndGetRoot('/collections');
  root.innerHTML = `<div class="flex justify-center py-20"><span class="spinner"></span></div>`;
  let collections;
  try { ({ collections } = await Api.listCollections()); } catch (e) { root.innerHTML = errorBlock(e); return; }

  root.innerHTML = `
    <div class="fade-in">
      <div class="flex items-center justify-between mb-6">
        <div>
          <h1 class="text-2xl font-bold text-white mb-1">Collections</h1>
          <p class="text-slate-500 text-sm">Curated groups of conversations and messages.</p>
        </div>
        <button id="new-coll-btn" class="bg-accent hover:bg-accent/80 text-white text-sm rounded-lg px-4 py-2"><i class="fa-solid fa-plus mr-1"></i>New collection</button>
      </div>
      <div class="grid sm:grid-cols-2 lg:grid-cols-3 gap-4" id="coll-grid">
        ${collections.length ? collections.map(collectionCard).join('') : ''}
      </div>
      ${collections.length ? '' : emptyState('No collections yet. Add conversations from search results or a conversation page.')}
    </div>
  `;
  document.getElementById('new-coll-btn').addEventListener('click', async () => {
    const name = prompt('Collection name:');
    if (!name) return;
    try { await Api.createCollection(name, null); Views.collections(); } catch (e) { Toast(e.message, 'error'); }
  });
  document.querySelectorAll('[data-open-coll]').forEach((el) => el.addEventListener('click', () => Router.navigate(`/collections/${el.dataset.openColl}`)));
  document.querySelectorAll('[data-del-coll]').forEach((el) =>
    el.addEventListener('click', async (e) => {
      e.stopPropagation();
      if (!confirm('Delete this collection?')) return;
      await Api.deleteCollection(el.dataset.delColl);
      Views.collections();
    })
  );
};

function collectionCard(c) {
  return `<div class="card p-4">
    <div class="flex items-start justify-between">
      <div data-open-coll="${c.id}" class="cursor-pointer flex-1">
        <h3 class="font-semibold text-slate-100">${escapeHtml(c.name)}</h3>
        <p class="text-xs text-slate-500 mt-1">${c.itemCount} item${c.itemCount === 1 ? '' : 's'}</p>
      </div>
      <button data-del-coll="${c.id}" class="text-slate-600 hover:text-red-400 text-xs"><i class="fa-solid fa-trash"></i></button>
    </div>
  </div>`;
}

Views.collectionDetail = async function (params) {
  const root = mountShellAndGetRoot('/collections');
  root.innerHTML = `<div class="flex justify-center py-20"><span class="spinner"></span></div>`;
  let conversations;
  try { ({ conversations } = await Api.collectionItems(params.id)); } catch (e) { root.innerHTML = errorBlock(e); return; }

  root.innerHTML = `
    <div class="fade-in">
      <button onclick="Router.navigate('/collections')" class="text-xs text-slate-500 hover:text-white mb-4"><i class="fa-solid fa-arrow-left mr-1"></i> All collections</button>
      <h1 class="text-2xl font-bold text-white mb-6">Collection</h1>
      <div class="space-y-3">
        ${conversations.length ? conversations.map(timelineItem).join('') : emptyState('No conversations in this collection yet.')}
      </div>
    </div>
  `;
  root.querySelectorAll('[data-open-conv]').forEach((el) => el.addEventListener('click', () => Router.navigate(`/conversation/${el.dataset.openConv}`)));
};

// ---------------------------------------------------------------------------
// SYNC CONTROL CENTER — human-in-the-loop takeover
// ---------------------------------------------------------------------------
Views.sync = async function () {
  const root = mountShellAndGetRoot('/sync');
  root.innerHTML = `<div class="flex justify-center py-20"><span class="spinner"></span></div>`;
  let jobs, accounts, ledger;
  try {
    [{ jobs }, { accounts }, { entries: ledger }] = await Promise.all([
      Api.listSyncJobs(), Api.listAccounts(), Api.recentLedger(100),
    ]);
  } catch (e) { root.innerHTML = errorBlock(e); return; }

  root.innerHTML = `
    <div class="fade-in">
      <h1 class="text-2xl font-bold text-white mb-1">Sync Control Center</h1>
      <p class="text-slate-500 text-sm mb-6">Rate-aware, incremental sync with full state tracking. You can take control at any time.</p>

      <div class="card p-5 mb-6">
        <h2 class="font-semibold text-slate-100 mb-4">Active &amp; recent sync jobs</h2>
        <div class="space-y-2">
          ${jobs.length ? jobs.map((j) => syncJobRow(j, accounts)).join('') : emptyState('No sync jobs running. Connect an account to start syncing.')}
        </div>
      </div>

      <div class="card p-5">
        <h2 class="font-semibold text-slate-100 mb-4">Acquisition ledger <span class="text-xs text-slate-500 font-normal">(every action, no silent failures)</span></h2>
        <div class="space-y-2 max-h-[32rem] overflow-y-auto pr-1">
          ${ledger.length ? ledger.map(ledgerRow).join('') : emptyState('No ledger entries yet.')}
        </div>
      </div>
    </div>
  `;

  root.querySelectorAll('[data-pause-job]').forEach((btn) =>
    btn.addEventListener('click', async () => { await Api.pauseJob(btn.dataset.pauseJob); Views.sync(); })
  );
  root.querySelectorAll('[data-resume-job]').forEach((btn) =>
    btn.addEventListener('click', async () => { await Api.resumeJob(btn.dataset.resumeJob); Views.sync(); })
  );
};

function syncJobRow(job, accounts) {
  const account = accounts.find((a) => a.id === job.accountId);
  const meta = PROVIDER_META[job.provider] || {};
  const canPause = job.state === 'RUNNING' || job.state === 'QUEUED';
  const canResume = job.state.startsWith('PAUSED');
  return `<div class="flex items-center justify-between border-b border-[#1c212b] last:border-0 py-3 text-sm">
    <div class="flex items-center gap-2">
      <i class="${meta.icon}" style="color:${meta.color}"></i>
      <span class="text-slate-200">${meta.name}</span>
      <span class="text-slate-600">${account ? escapeHtml(account.label) : job.accountId}</span>
    </div>
    <div class="flex items-center gap-3 text-xs text-slate-500">
      <span>${job.conversationsFetched}/${job.conversationsDiscovered} fetched</span>
      ${job.conversationsFailed ? `<span class="text-red-400">${job.conversationsFailed} failed</span>` : ''}
      <span class="badge ${jobStateClass(job.state)}">${job.state.replace(/_/g, ' ')}</span>
      ${canPause ? `<button data-pause-job="${job.id}" class="hover:text-white"><i class="fa-solid fa-hand"></i> Take control</button>` : ''}
      ${canResume ? `<button data-resume-job="${job.id}" class="hover:text-white"><i class="fa-solid fa-play"></i> Resume</button>` : ''}
    </div>
  </div>`;
}
function jobStateClass(state) {
  if (state === 'RUNNING') return 'badge-syncing';
  if (state === 'COMPLETED') return 'badge-synced';
  if (state.includes('RATE_LIMIT')) return 'badge-rate';
  if (state.includes('AUTH')) return 'badge-auth';
  if (state.includes('PAUSED')) return 'badge-paused';
  if (state === 'FAILED') return 'badge-error';
  return 'badge-none';
}

// ---------------------------------------------------------------------------
// ACCOUNTS — connected accounts management
// ---------------------------------------------------------------------------
Views.accounts = async function () {
  const root = mountShellAndGetRoot('/accounts');
  root.innerHTML = `<div class="flex justify-center py-20"><span class="spinner"></span></div>`;
  let accounts, providers;
  try {
    [{ accounts }, { providers }] = await Promise.all([Api.listAccounts(), Api.listProviders()]);
  } catch (e) { root.innerHTML = errorBlock(e); return; }
  accounts = accounts.filter((a) => a.providerIdentityLabel !== 'synthetic:shared-link');

  root.innerHTML = `
    <div class="fade-in">
      <div class="flex items-center justify-between mb-6">
        <div>
          <h1 class="text-2xl font-bold text-white mb-1">Connected Accounts</h1>
          <p class="text-slate-500 text-sm">Multiple accounts per provider are fully supported.</p>
        </div>
        <button id="add-provider-btn" class="bg-accent hover:bg-accent/80 text-white text-sm rounded-lg px-4 py-2"><i class="fa-solid fa-plus mr-1"></i>Add account</button>
      </div>
      <div class="space-y-3" id="accounts-list">
        ${accounts.length ? accounts.map(accountRow).join('') : emptyState('No accounts connected. Add one to start syncing.')}
      </div>
    </div>
  `;

  document.getElementById('add-provider-btn').addEventListener('click', () => {
    Modal({
      title: 'Add account',
      bodyHtml: `
        <div class="space-y-3">
          <select id="add-provider-select" class="w-full rounded-lg px-3 py-2 text-sm">
            ${providers.map((p) => `<option value="${p.id}">${p.label}</option>`).join('')}
          </select>
          <input id="add-provider-label" type="text" placeholder="Label (Personal, Work, Alt #2...)" value="Personal" class="w-full rounded-lg px-3 py-2 text-sm" />
          <button id="add-provider-submit" class="w-full bg-accent hover:bg-accent/80 text-white rounded-lg py-2 text-sm font-medium">Add</button>
        </div>
      `,
      onMount: (overlay) => {
        overlay.querySelector('#add-provider-submit').addEventListener('click', async () => {
          try {
            const provider = overlay.querySelector('#add-provider-select').value;
            const label = overlay.querySelector('#add-provider-label').value.trim() || 'Personal';
            await Api.createAccount(provider, label);
            overlay.remove();
            Views.accounts();
          } catch (e) { Toast(e.message, 'error'); }
        });
      },
    });
  });

  root.querySelectorAll('[data-connect]').forEach((btn) => btn.addEventListener('click', () => showPairingCode(btn.dataset.connect, Views.accounts)));
  root.querySelectorAll('[data-pause-acct]').forEach((btn) => btn.addEventListener('click', async () => { await Api.pauseAccount(btn.dataset.pauseAcct); Views.accounts(); }));
  root.querySelectorAll('[data-resume-acct]').forEach((btn) => btn.addEventListener('click', async () => { await Api.resumeAccount(btn.dataset.resumeAcct); Views.accounts(); }));
  root.querySelectorAll('[data-del-acct]').forEach((btn) =>
    btn.addEventListener('click', async () => {
      if (!confirm('Disconnect this account and purge its stored credentials? Existing archived conversations are kept.')) return;
      await Api.deleteAccount(btn.dataset.delAcct);
      Views.accounts();
    })
  );
};

function accountRow(a) {
  const meta = PROVIDER_META[a.provider] || {};
  const canConnect = a.connectionState === 'NOT_CONNECTED' || a.connectionState === 'AUTH_REQUIRED' || a.connectionState === 'DISCONNECTED';
  const canPause = ['SYNCED', 'SYNCING'].includes(a.connectionState);
  const canResume = a.connectionState === 'PAUSED';
  return `<div class="card p-4 flex items-center justify-between flex-wrap gap-3">
    <div class="flex items-center gap-3">
      <i class="${meta.icon} text-xl" style="color:${meta.color}"></i>
      <div>
        <div class="text-sm font-semibold text-slate-100">${meta.name} · ${escapeHtml(a.label)}</div>
        <div class="text-xs text-slate-500">${a.providerIdentityLabel ? escapeHtml(a.providerIdentityLabel) : 'Not yet authenticated'} · Last sync: ${fmtRelative(a.lastSync)}</div>
        ${a.lastError ? `<div class="text-xs text-red-400 mt-0.5">${escapeHtml(a.lastError)}</div>` : ''}
      </div>
    </div>
    <div class="flex items-center gap-2">
      ${StateBadge(a.connectionState)}
      ${canConnect ? `<button data-connect="${a.id}" class="text-xs card px-3 py-1.5 hover:border-accent">Connect</button>` : ''}
      ${canPause ? `<button data-pause-acct="${a.id}" class="text-xs card px-3 py-1.5 hover:border-accent">Pause</button>` : ''}
      ${canResume ? `<button data-resume-acct="${a.id}" class="text-xs card px-3 py-1.5 hover:border-accent">Resume</button>` : ''}
      <button data-del-acct="${a.id}" class="text-xs text-red-400 hover:text-red-300 px-2"><i class="fa-solid fa-trash"></i></button>
    </div>
  </div>`;
}

// ---------------------------------------------------------------------------
// IMPORT SHARED LINK — conversation reconstruction
// ---------------------------------------------------------------------------
Views.import = async function () {
  const root = mountShellAndGetRoot('/import');
  root.innerHTML = `
    <div class="fade-in max-w-2xl">
      <h1 class="text-2xl font-bold text-white mb-1">Import from a shared link</h1>
      <p class="text-slate-500 text-sm mb-6">Reconstruct a conversation from a public share URL — no login required, since the provider already made it public. Provenance is preserved (marked "from shared link").</p>
      <div class="card p-5">
        <label class="text-xs text-slate-400 block mb-1">Shared conversation URL</label>
        <div class="flex gap-2">
          <input id="share-url" type="text" placeholder="https://chatgpt.com/share/..." class="flex-1 rounded-lg px-3 py-2 text-sm" />
          <button id="import-btn" class="bg-accent hover:bg-accent/80 text-white rounded-lg px-4 py-2 text-sm font-medium">Import</button>
        </div>
        <div id="import-status" class="mt-4 text-sm"></div>
        <div class="mt-5 text-xs text-slate-500">
          <p class="font-semibold text-slate-400 mb-1">Supported share-link formats:</p>
          <ul class="list-disc list-inside space-y-0.5">
            <li>chatgpt.com/share/... or chat.openai.com/share/...</li>
            <li>claude.ai/share/...</li>
            <li>gemini.google.com/share/... or g.co/gemini/share/...</li>
            <li>perplexity.ai/search/...</li>
            <li>grok.com/share/... or x.com/share/...</li>
            <li>manus.im/share/...</li>
            <li>genspark.ai/agents/... or /share/...</li>
          </ul>
        </div>
      </div>
    </div>
  `;
  document.getElementById('import-btn').addEventListener('click', async () => {
    const url = document.getElementById('share-url').value.trim();
    const statusEl = document.getElementById('import-status');
    if (!url) return;
    statusEl.innerHTML = `<span class="spinner"></span> Fetching &amp; reconstructing conversation...`;
    try {
      const res = await Api.importSharedLink(url);
      statusEl.innerHTML = `<span class="text-emerald-400"><i class="fa-solid fa-check mr-1"></i>Imported successfully (${res.status}).</span> <a href="#/conversation/${res.conversationId}" class="text-accent2 hover:underline ml-2">Open conversation</a>`;
    } catch (e) {
      statusEl.innerHTML = `<span class="text-red-400"><i class="fa-solid fa-triangle-exclamation mr-1"></i>${escapeHtml(e.message)}</span>`;
    }
  });
};

// ---------------------------------------------------------------------------
// EXPORT — Markdown / plain text / JSON / ZIP + Sync Agent setup guide
// ---------------------------------------------------------------------------
Views.export = async function () {
  const root = mountShellAndGetRoot('/export');
  const { providers } = await Api.listProviders().catch(() => ({ providers: [] }));

  root.innerHTML = `
    <div class="fade-in max-w-3xl space-y-8">
      <div>
        <h1 class="text-2xl font-bold text-white mb-1">Export everything</h1>
        <p class="text-slate-500 text-sm">Leave at any time with complete data. No lock-in.</p>
      </div>

      <div class="card p-5">
        <h2 class="font-semibold text-slate-100 mb-4">Full archive export</h2>
        <div class="flex flex-wrap gap-2">
          ${['markdown', 'json', 'plaintext', 'zip'].map((f) => `<button data-export-format="${f}" class="text-sm card px-4 py-2 hover:border-accent capitalize">${f === 'zip' ? 'ZIP (all formats)' : f}</button>`).join('')}
        </div>
        <div id="export-status" class="mt-3 text-sm"></div>
      </div>

      <div class="card p-5">
        <h2 class="font-semibold text-slate-100 mb-2">Local Sync Agent — human-in-the-loop connector</h2>
        <p class="text-xs text-slate-500 mb-3">
          Cloudflare Workers can't run a real browser, so THE ARCHIVE ships a small companion app —
          <strong>the Sync Agent</strong> — that runs on your own computer. It opens an isolated Chromium
          profile per connected account, you log in yourself (including MFA/CAPTCHA), and it pushes your
          conversations to your archive using a scoped, revocable token. Your provider password is never
          seen by, or sent to, THE ARCHIVE.
        </p>
        <ol class="text-xs text-slate-400 list-decimal list-inside space-y-1">
          <li>Download &amp; run the Sync Agent from <code class="text-accent2">/sync-agent</code> in this project (<code>npm install && npm start</code>).</li>
          <li>In THE ARCHIVE, go to <a href="#/accounts" class="text-accent2 underline">Connected Accounts</a> and click Connect on the account you want.</li>
          <li>Copy the pairing code shown into the Sync Agent terminal/UI.</li>
          <li>Log in to the provider yourself in the isolated browser window that opens.</li>
          <li>Sync begins automatically — watch progress in the <a href="#/sync" class="text-accent2 underline">Sync Control Center</a>.</li>
        </ol>
      </div>
    </div>
  `;

  root.querySelectorAll('[data-export-format]').forEach((btn) =>
    btn.addEventListener('click', async () => {
      const statusEl = document.getElementById('export-status');
      statusEl.innerHTML = `<span class="spinner"></span> Preparing export...`;
      try {
        const { blob, filename } = await Api.exportData({ format: btn.dataset.exportFormat });
        downloadBlob(blob, filename);
        statusEl.innerHTML = `<span class="text-emerald-400"><i class="fa-solid fa-check mr-1"></i>Downloaded ${filename}</span>`;
      } catch (e) {
        statusEl.innerHTML = `<span class="text-red-400">${escapeHtml(e.message)}</span>`;
      }
    })
  );
};
