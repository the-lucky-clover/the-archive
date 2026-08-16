// THE ARCHIVE — reusable UI components (template-string based, framework-free)

function Toast(msg, type = 'info') {
  const el = document.createElement('div');
  const colors = { info: 'border-slate-600', error: 'border-red-500 text-red-300', success: 'border-emerald-500 text-emerald-300' };
  el.className = `fixed bottom-6 right-6 z-[999] card ${colors[type] || colors.info} px-4 py-3 text-sm fade-in shadow-xl`;
  el.textContent = msg;
  document.body.appendChild(el);
  setTimeout(() => { el.style.opacity = '0'; el.style.transition = 'opacity .3s'; setTimeout(() => el.remove(), 300); }, 3200);
}

function Modal({ title, bodyHtml, onMount, wide }) {
  const overlay = document.createElement('div');
  overlay.className = 'fixed inset-0 bg-black/70 z-[900] flex items-center justify-center p-4 fade-in';
  overlay.innerHTML = `
    <div class="card ${wide ? 'max-w-2xl' : 'max-w-md'} w-full max-h-[85vh] overflow-y-auto">
      <div class="flex items-center justify-between px-5 py-4 border-b border-[#232833]">
        <h3 class="font-semibold text-slate-100">${title}</h3>
        <button data-close class="text-slate-400 hover:text-white"><i class="fa-solid fa-xmark"></i></button>
      </div>
      <div class="p-5">${bodyHtml}</div>
    </div>
  `;
  overlay.addEventListener('click', (e) => { if (e.target === overlay || e.target.closest('[data-close]')) overlay.remove(); });
  document.body.appendChild(overlay);
  if (onMount) onMount(overlay);
  return overlay;
}

function ProviderChip(providerId, opts = {}) {
  const meta = PROVIDER_META[providerId] || { name: providerId, icon: 'fa-solid fa-circle', color: '#666' };
  return `<span class="provider-chip" ${opts.style ? `style="${opts.style}"` : ''}>
    <i class="${meta.icon}" style="color:${meta.color}"></i> ${meta.name}
  </span>`;
}

function StateBadge(state) {
  const s = STATE_BADGE[state] || STATE_BADGE.NOT_CONNECTED;
  return `<span class="badge ${s.cls}"><i class="fa-solid ${s.icon}"></i> ${s.label}</span>`;
}

function EvidenceCard(item) {
  const meta = PROVIDER_META[item.provider] || {};
  const matchLabel = { lexical: 'Exact match', semantic: 'Semantic match', both: 'Exact + Semantic' }[item.matchType] || '';
  return `
  <article class="evidence-card card p-4 fade-in" data-conversation-id="${item.conversationId}" data-message-id="${item.messageId || ''}">
    <div class="flex items-start justify-between gap-3 mb-2">
      <div class="flex items-center gap-2 flex-wrap">
        ${ProviderChip(item.provider)}
        <span class="text-xs text-slate-500"><i class="fa-solid fa-user-circle"></i> ${escapeHtml(item.accountLabel)}</span>
        <span class="text-xs text-slate-600">•</span>
        <span class="text-xs text-slate-500">${fmtDate(item.timestamp)}</span>
        ${matchLabel ? `<span class="text-[10px] uppercase tracking-wide px-2 py-0.5 rounded-full bg-accent/10 text-accent">${matchLabel}</span>` : ''}
      </div>
      <span class="text-xs text-slate-600 font-mono">${(item.score || 0).toFixed(3)}</span>
    </div>
    <h4 class="font-semibold text-slate-100 mb-1 truncate">${escapeHtml(item.title)}</h4>
    <p class="text-sm text-slate-400 leading-relaxed">${item.snippet}</p>
    <div class="flex items-center gap-3 mt-3 pt-3 border-t border-[#1c212b] text-xs">
      <button class="text-slate-400 hover:text-accent2 evidence-open" title="Open conversation"><i class="fa-solid fa-arrow-up-right-from-square"></i> Open</button>
      <button class="text-slate-400 hover:text-accent2 evidence-jump" title="Jump to message"><i class="fa-solid fa-location-arrow"></i> Jump to message</button>
      <button class="text-slate-400 hover:text-accent2 evidence-copy" title="Copy"><i class="fa-solid fa-copy"></i> Copy</button>
      <button class="text-slate-400 hover:text-accent2 evidence-export" title="Export"><i class="fa-solid fa-file-export"></i> Export</button>
      <button class="text-slate-400 hover:text-accent2 evidence-collect" title="Add to Collection"><i class="fa-solid fa-bookmark"></i> Collection</button>
    </div>
  </article>`;
}

function bindEvidenceCardActions(container) {
  container.querySelectorAll('.evidence-card').forEach((card) => {
    const conversationId = card.dataset.conversationId;
    const messageId = card.dataset.messageId;
    card.querySelector('.evidence-open')?.addEventListener('click', () => Router.navigate(`/conversation/${conversationId}`));
    card.querySelector('.evidence-jump')?.addEventListener('click', () => Router.navigate(`/conversation/${conversationId}?jump=${messageId}`));
    card.querySelector('.evidence-copy')?.addEventListener('click', async () => {
      const snippet = card.querySelector('p').innerText;
      await navigator.clipboard.writeText(snippet);
      Toast('Copied to clipboard', 'success');
    });
    card.querySelector('.evidence-export')?.addEventListener('click', async () => {
      try {
        const { blob, filename } = await Api.exportData({ format: 'markdown', conversationIds: [conversationId] });
        downloadBlob(blob, filename);
        Toast('Exported', 'success');
      } catch (e) { Toast(e.message, 'error'); }
    });
    card.querySelector('.evidence-collect')?.addEventListener('click', () => openAddToCollectionModal(conversationId, messageId));
  });
}

function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = filename;
  document.body.appendChild(a); a.click(); a.remove();
  URL.revokeObjectURL(url);
}

async function openAddToCollectionModal(conversationId, messageId) {
  let collections = [];
  try { collections = (await Api.listCollections()).collections; } catch {}
  const optionsHtml = collections.map((c) => `<option value="${c.id}">${escapeHtml(c.name)} (${c.itemCount})</option>`).join('');
  Modal({
    title: 'Add to Collection',
    bodyHtml: `
      <div class="space-y-3">
        <div>
          <label class="text-xs text-slate-400 block mb-1">Existing collection</label>
          <select id="coll-select" class="w-full rounded-lg px-3 py-2 text-sm">
            <option value="">— choose —</option>
            ${optionsHtml}
          </select>
        </div>
        <div class="text-center text-xs text-slate-500">or create new</div>
        <input id="coll-new-name" type="text" placeholder="New collection name" class="w-full rounded-lg px-3 py-2 text-sm" />
        <button id="coll-submit" class="w-full bg-accent hover:bg-accent/80 text-white rounded-lg py-2 text-sm font-medium">Add</button>
      </div>
    `,
    onMount: (overlay) => {
      overlay.querySelector('#coll-submit').addEventListener('click', async () => {
        try {
          let collectionId = overlay.querySelector('#coll-select').value;
          const newName = overlay.querySelector('#coll-new-name').value.trim();
          if (!collectionId && newName) {
            const res = await Api.createCollection(newName, null);
            collectionId = res.collection.id;
          }
          if (!collectionId) return Toast('Choose or create a collection', 'error');
          await Api.addToCollection(collectionId, conversationId, messageId || null, null);
          Toast('Added to collection', 'success');
          overlay.remove();
        } catch (e) { Toast(e.message, 'error'); }
      });
    },
  });
}

function AppShell(activePath) {
  const links = [
    { path: '/dashboard', icon: 'fa-gauge-high', label: 'Dashboard' },
    { path: '/search', icon: 'fa-magnifying-glass', label: 'Search' },
    { path: '/timeline', icon: 'fa-timeline', label: 'Timeline' },
    { path: '/collections', icon: 'fa-bookmark', label: 'Collections' },
    { path: '/sync', icon: 'fa-arrows-rotate', label: 'Sync Center' },
    { path: '/import', icon: 'fa-link', label: 'Import Shared Link' },
    { path: '/export', icon: 'fa-file-export', label: 'Export' },
    { path: '/accounts', icon: 'fa-user-group', label: 'Connected Accounts' },
  ];
  const navHtml = links
    .map(
      (l) => `<a href="#${l.path}" class="nav-link flex items-center gap-3 px-3 py-2 rounded-lg text-sm text-slate-400 hover:text-white hover:bg-white/5 ${activePath.startsWith(l.path) ? 'active' : ''}">
        <i class="fa-solid ${l.icon} w-4"></i> ${l.label}
      </a>`
    )
    .join('');

  return `
    <div class="flex min-h-screen">
      <aside class="w-64 shrink-0 border-r border-[#1c212b] p-4 hidden md:flex md:flex-col gap-1">
        <div class="flex items-center gap-2 px-2 pb-5 pt-1">
          <div class="w-8 h-8 rounded-lg glow-border flex items-center justify-center"><div class="w-full h-full rounded-[10px] bg-ink flex items-center justify-center"><i class="fa-solid fa-boxes-stacked text-accent2 text-sm"></i></div></div>
          <div>
            <div class="font-bold text-white leading-tight">THE ARCHIVE</div>
            <div class="text-[10px] text-slate-500 leading-tight">your entire AI history</div>
          </div>
        </div>
        ${navHtml}
        <div class="mt-auto pt-4">
          <button id="logout-btn" class="w-full flex items-center gap-2 px-3 py-2 rounded-lg text-sm text-slate-500 hover:text-red-400 hover:bg-white/5"><i class="fa-solid fa-right-from-bracket"></i> Log out</button>
        </div>
      </aside>
      <main class="flex-1 min-w-0">
        <div class="md:hidden flex items-center justify-between p-3 border-b border-[#1c212b]">
          <div class="font-bold text-white">THE ARCHIVE</div>
          <select onchange="Router.navigate(this.value)" class="text-xs rounded-lg px-2 py-1">
            ${links.map((l) => `<option value="${l.path}">${l.label}</option>`).join('')}
          </select>
        </div>
        <div id="view-root" class="p-4 md:p-8 max-w-6xl mx-auto"></div>
      </main>
    </div>
  `;
}
