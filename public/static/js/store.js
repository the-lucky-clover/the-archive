// THE ARCHIVE — tiny app store + hash router
const Store = {
  state: {
    authenticated: false,
    configured: false,
    onboardingDone: localStorage.getItem('archive_onboarding_done') === '1',
    accounts: [],
    providers: [],
  },
  listeners: [],
  subscribe(fn) { this.listeners.push(fn); },
  set(patch) {
    Object.assign(this.state, patch);
    this.listeners.forEach((fn) => fn(this.state));
  },
  markOnboardingDone() {
    localStorage.setItem('archive_onboarding_done', '1');
    this.set({ onboardingDone: true });
  },
};

const PROVIDER_META = {
  chatgpt: { name: 'ChatGPT', icon: 'fa-solid fa-comments', color: '#10a37f' },
  claude: { name: 'Claude', icon: 'fa-solid fa-feather', color: '#d97757' },
  gemini: { name: 'Google Gemini', icon: 'fa-solid fa-star', color: '#4285f4' },
  perplexity: { name: 'Perplexity', icon: 'fa-solid fa-magnifying-glass', color: '#20b8cd' },
  grok: { name: 'Grok', icon: 'fa-solid fa-bolt', color: '#e5e7eb' },
  manus: { name: 'manus.im', icon: 'fa-solid fa-hand', color: '#f59e0b' },
  genspark: { name: 'genspark.ai', icon: 'fa-solid fa-sparkles', color: '#a855f7' },
};

const STATE_BADGE = {
  SYNCED: { cls: 'badge-synced', label: 'Synced', icon: 'fa-check' },
  SYNCING: { cls: 'badge-syncing', label: 'Syncing', icon: 'fa-rotate' },
  CONNECTING: { cls: 'badge-syncing', label: 'Connecting', icon: 'fa-rotate' },
  AUTH_REQUIRED: { cls: 'badge-auth', label: 'Auth required', icon: 'fa-triangle-exclamation' },
  RATE_LIMITED: { cls: 'badge-rate', label: 'Rate limited', icon: 'fa-hourglass-half' },
  PAUSED: { cls: 'badge-paused', label: 'Paused', icon: 'fa-pause' },
  ERROR: { cls: 'badge-error', label: 'Error', icon: 'fa-circle-exclamation' },
  NOT_CONNECTED: { cls: 'badge-none', label: 'Not connected', icon: 'fa-plug-circle-xmark' },
  DISCONNECTED: { cls: 'badge-none', label: 'Disconnected', icon: 'fa-plug-circle-xmark' },
};

// -- Hash router --------------------------------------------------------------
const Router = {
  routes: {},
  on(path, handler) { this.routes[path] = handler; },
  start() {
    window.addEventListener('hashchange', () => this.resolve());
    this.resolve();
  },
  navigate(path) { window.location.hash = path; },
  resolve() {
    const hash = window.location.hash.replace(/^#/, '') || '/';
    const [path, queryString] = hash.split('?');
    const params = Object.fromEntries(new URLSearchParams(queryString || ''));
    const parts = path.split('/').filter(Boolean);
    for (const [route, handler] of Object.entries(this.routes)) {
      const routeParts = route.split('/').filter(Boolean);
      if (routeParts.length !== parts.length) continue;
      const match = {};
      let ok = true;
      for (let i = 0; i < routeParts.length; i++) {
        if (routeParts[i].startsWith(':')) match[routeParts[i].slice(1)] = decodeURIComponent(parts[i]);
        else if (routeParts[i] !== parts[i]) { ok = false; break; }
      }
      if (ok) return handler({ ...match, ...params });
    }
    this.routes['/404'] ? this.routes['/404']() : null;
  },
};

function fmtDate(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  return d.toLocaleString(undefined, { year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
}
function fmtRelative(iso) {
  if (!iso) return 'never';
  const diffMs = Date.now() - new Date(iso).getTime();
  const mins = Math.round(diffMs / 60000);
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.round(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  const days = Math.round(hrs / 24);
  return `${days}d ago`;
}
function escapeHtml(str) {
  return (str || '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
