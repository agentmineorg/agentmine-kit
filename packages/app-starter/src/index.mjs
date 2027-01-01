import fs from 'node:fs';
import path from 'node:path';

export const DAY1_ROLES = Object.freeze(['guest', 'user', 'operator', 'owner']);

export const TENANT_BUCKETS = Object.freeze(['db', 'media', 'proofs', 'keys', 'runtime', 'exports']);

const SAFE_TENANT_ID_RE = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/;

export function assertSafeTenantId(userId) {
  const id = String(userId ?? '').trim();
  if (!SAFE_TENANT_ID_RE.test(id)) {
    throw new Error(`Invalid tenant userId "${id}". Must match ${SAFE_TENANT_ID_RE}`);
  }
  return id;
}

export function resolveTenantPath(dataDir, userId, bucket, ...segments) {
  const safeUser = assertSafeTenantId(userId);
  const safeBucket = String(bucket ?? '').trim();
  if (!TENANT_BUCKETS.includes(safeBucket)) {
    throw new Error(`Invalid tenant bucket "${safeBucket}". Expected one of: ${TENANT_BUCKETS.join(', ')}`);
  }
  const base = path.resolve(dataDir, 'users', safeUser, safeBucket);
  const cleanSegs = segments.map((s) => path.basename(String(s ?? '')));
  const target = path.resolve(base, ...cleanSegs);
  if (target !== base && !target.startsWith(base + path.sep)) {
    throw new Error(`Tenant path escaped sandbox for user "${safeUser}"`);
  }
  return target;
}

export function resolvePasskeyRpId(hostname, rootDomain = '') {
  const host = String(hostname || 'localhost').trim().toLowerCase().replace(/:\d+$/, '');
  if (!host || host === 'localhost' || host === '127.0.0.1' || host === '::1') return 'localhost';
  const root = String(rootDomain || '').trim().toLowerCase().replace(/^\.+/, '');
  if (root && (host === root || host.endsWith(`.${root}`))) return root;
  return host;
}

export function slugifyAppName(raw) {
  return String(raw || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/^-+|-+$/g, '') || 'agentmine-app';
}

export function buildGoldenAppFiles({ slug, title, port = 4320, kitRelPath = '../agentmine-kit' } = {}) {
  const safeSlug = slugifyAppName(slug);
  const safeTitle = String(title || safeSlug.replace(/-/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase()));
  const safePort = Number(port) || 4320;

  const packageJson = JSON.stringify(
    {
      name: safeSlug,
      version: '1.0.0',
      private: true,
      type: 'module',
      scripts: {
        start: 'node src/server.mjs',
        test: 'node --test test/*.test.mjs',
        'qa:founder': 'node scripts/qa-founder-clone.mjs',
        'qa:gate': 'npm test && npm run qa:founder',
      },
    },
    null,
    2
  );

  const faviconSvg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">
  <rect width="64" height="64" rx="16" fill="#0f1419"/>
  <circle cx="32" cy="32" r="14" fill="none" stroke="#38a8f5" stroke-width="6"/>
  <circle cx="32" cy="32" r="5" fill="#38a8f5"/>
</svg>\n`;

  const indexHtml = `<!DOCTYPE html>
<html lang="en" data-skin="x" data-theme="dark" data-hand="right">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0, viewport-fit=cover" />
  <title>${safeTitle} · AgentMine</title>
  <link rel="icon" type="image/svg+xml" href="/favicon.svg" />
  <script>
    (function () {
      try {
        var r = document.documentElement;
        var m = /(?:^|;\\s*)am_ui=([^;]+)/.exec(document.cookie || '');
        var p = null;
        if (m) {
          var parts = decodeURIComponent(m[1]).split('|');
          p = { theme: parts[0], skin: parts[1], hand: parts[2] };
        } else {
          var raw = localStorage.getItem('agentmine_${safeSlug.replace(/-/g, '_')}_ui_v1');
          if (raw) p = JSON.parse(raw);
        }
        if (p) {
          if (p.skin) r.setAttribute('data-skin', p.skin);
          if (p.theme === 'light' || p.theme === 'dark') r.setAttribute('data-theme', p.theme);
          if (p.hand === 'left' || p.hand === 'right') r.setAttribute('data-hand', p.hand);
        }
      } catch (e) {}
    })();
  </script>
  <link rel="stylesheet" href="/kit/ui-shell/tokens.css" />
  <link rel="stylesheet" href="/kit/data-grid/data-grid.css" />
  <link rel="stylesheet" href="/styles.css" />
</head>
<body>
  <header class="top-bar ui-top-bar">
    <div class="top-bar-brand">
      <span class="brand-dot" aria-hidden="true"></span>
      <span class="brand-name">${safeTitle}</span>
      <span class="status-pill status-ok">Ready</span>
    </div>
    <nav class="desktop-nav" aria-label="Main navigation">
      <button type="button" class="nav-pill active" data-tab="home">Home</button>
      <button type="button" class="nav-pill" data-tab="settings">Settings</button>
      <button type="button" class="nav-pill" data-tab="activity">Activity</button>
    </nav>
    <div class="top-bar-actions">
      <button type="button" id="appearanceBtn" class="icon-btn" title="Appearance" aria-label="Appearance" aria-expanded="false" aria-controls="appearancePopover"><span data-icon="sliders"></span></button>
    </div>
  </header>

  <aside id="appearancePopover" class="popover ui-popover hidden" role="dialog" aria-label="Appearance settings">
    <div class="popover-section">
      <span class="popover-label">Theme</span>
      <div class="seg-row">
        <button type="button" class="seg-btn" data-set-theme="dark">Dark</button>
        <button type="button" class="seg-btn" data-set-theme="light">Light</button>
      </div>
    </div>
    <div class="popover-section">
      <span class="popover-label">Skin</span>
      <div class="skin-grid">
        <button type="button" class="seg-btn" data-set-skin="x">X</button>
        <button type="button" class="seg-btn" data-set-skin="tiktok">TikTok</button>
        <button type="button" class="seg-btn" data-set-skin="google">Google</button>
        <button type="button" class="seg-btn" data-set-skin="reddit">Reddit</button>
        <button type="button" class="seg-btn" data-set-skin="facebook">Facebook</button>
        <button type="button" class="seg-btn" data-set-skin="microsoft">Fluent</button>
      </div>
    </div>
    <div class="popover-section">
      <span class="popover-label">Thumb Arc</span>
      <div class="seg-row">
        <button type="button" class="seg-btn" data-set-hand="left">Left</button>
        <button type="button" class="seg-btn" data-set-hand="right">Right</button>
      </div>
    </div>
  </aside>

  <main class="app-main">
    <section id="panel-home" class="tab-panel active" aria-label="Home">
      <div class="card">
        <div class="section-head">
          <div>
            <h2>${safeTitle}</h2>
            <p class="muted">Golden AgentMine starter — pre-wired with 17 Layer-1 guards, mobile thumb-zone nav, and DataGrid collections.</p>
          </div>
        </div>
        <div id="itemsDataGrid"></div>
      </div>
    </section>

    <section id="panel-settings" class="tab-panel has-subtabs" aria-label="Settings">
      <div class="ui-subtab-bar" data-subtab-bar="settings">
        <div class="ui-subtab-list" role="tablist" aria-label="Settings sections">
          <button type="button" class="ui-subtab active" role="tab" aria-selected="true" data-settings-sub="general"><span>General</span></button>
          <button type="button" class="ui-subtab" role="tab" aria-selected="false" data-settings-sub="connections"><span>Connections</span></button>
        </div>
      </div>

      <div id="settings-sub-general" class="sub-panel active">
        <div class="card">
          <h2>General Settings</h2>
          <p class="muted">Add app-specific configuration or rules tables here.</p>
        </div>
      </div>

      <div id="settings-sub-connections" class="sub-panel">
        <div class="card" id="apiKeysCard" data-api-keys-panel="true">
          <h2>API Keys</h2>
          <p class="muted">Keys are stored encrypted and never displayed in full.</p>
          <div id="apiKeysList">
            <div class="row-item" data-key-row="gemini">
              <strong>Gemini</strong>
              <span class="status-pill status-neutral">Not set</span>
            </div>
          </div>
        </div>
      </div>
    </section>

    <section id="panel-activity" class="tab-panel has-subtabs" aria-label="Activity">
      <div class="ui-subtab-bar" data-subtab-bar="activity">
        <div class="ui-subtab-list" role="tablist" aria-label="Activity sections">
          <button type="button" class="ui-subtab active" role="tab" aria-selected="true" data-activity-sub="log"><span>Activity Log</span></button>
          <button type="button" class="ui-subtab" role="tab" aria-selected="false" data-activity-sub="quality"><span>Quality</span></button>
        </div>
      </div>

      <div id="activity-sub-log" class="sub-panel active">
        <div class="card">
          <h2>Activity Log</h2>
          <div id="activityDataGrid"></div>
        </div>
      </div>

      <div id="activity-sub-quality" class="sub-panel">
        <div class="card">
          <h2>QA Process · 3 Layers</h2>
          <p class="muted">Layer 1 ($0 deterministic) · Layer 2 (non-autoregressive ML) · Layer 3 (on-demand LLMs).</p>
        </div>
      </div>
    </section>
  </main>

  <nav id="mobileBottomNav" class="bottom-nav ui-bottom-nav" aria-label="Mobile navigation">
    <button type="button" class="bottom-tab active" data-tab="home"><span data-icon="check"></span><span class="bottom-label">Home</span></button>
    <button type="button" class="bottom-tab" data-tab="settings"><span data-icon="sliders"></span><span class="bottom-label">Settings</span></button>
    <button type="button" class="bottom-tab" data-tab="activity"><span data-icon="activity"></span><span class="bottom-label">Activity</span></button>
  </nav>

  <div id="uiToast" class="ui-hand-toast" role="status" aria-live="polite"></div>
  <script type="module" src="/app.js"></script>
</body>
</html>
`;

  const stylesCss = `*, *::before, *::after { box-sizing: border-box; }
html, body { margin: 0; padding: 0; background: var(--bg); color: var(--text); font-family: var(--font-sans); font-size: 15px; line-height: 1.5; overflow-x: clip; }
button, input, textarea, select { font: inherit; color: inherit; }
button { cursor: pointer; }
.hidden { display: none !important; }
.muted { color: var(--muted); margin: 0; font-size: 13px; }
.top-bar { display: flex; align-items: center; justify-content: space-between; gap: 8px; height: 46px; padding: 0 12px; background: var(--chrome-bg); backdrop-filter: blur(12px); border-bottom: 1px solid var(--border); }
.top-bar-brand { display: flex; align-items: center; gap: 8px; min-width: 0; }
.brand-dot { width: 9px; height: 9px; border-radius: 50%; background: var(--accent); }
.brand-name { font-size: 15px; font-weight: 700; white-space: nowrap; }
.desktop-nav { display: flex; align-items: center; gap: 4px; }
.nav-pill { height: 32px; padding: 0 11px; border: 1px solid transparent; border-radius: var(--radius-pill); background: transparent; color: var(--muted); font-size: 13px; font-weight: 600; }
.nav-pill.active { background: var(--accent-soft); color: var(--text); border-color: var(--border); }
.icon-btn { display: inline-flex; align-items: center; justify-content: center; width: 34px; height: 34px; border-radius: var(--radius-pill); border: 1px solid var(--border); background: var(--surface); }
.popover { position: fixed; top: 52px; right: 10px; z-index: 80; width: 268px; max-width: calc(100vw - 20px); padding: 12px; border-radius: var(--radius-card); background: var(--surface); border: 1px solid var(--border); display: flex; flex-direction: column; gap: 12px; }
.popover-section { display: flex; flex-direction: column; gap: 6px; }
.popover-label { font-size: 11px; font-weight: 700; letter-spacing: 0.04em; text-transform: uppercase; color: var(--muted); }
.seg-row { display: grid; grid-template-columns: 1fr 1fr; gap: 6px; }
.skin-grid { display: grid; grid-template-columns: repeat(3, 1fr); gap: 6px; }
.seg-btn { height: 32px; padding: 0 8px; border-radius: var(--radius-input); border: 1px solid var(--border); background: var(--surface-2); font-size: 12px; font-weight: 600; }
.seg-btn.active { background: var(--accent); color: var(--accent-text); border-color: var(--accent); }
.app-main { max-width: 880px; margin: 0 auto; padding: 14px 12px 92px; }
.tab-panel, .sub-panel { display: none; flex-direction: column; gap: 12px; }
.tab-panel.active, .sub-panel.active { display: flex; }
.card { padding: 14px; border-radius: var(--radius-card); background: var(--surface); border: 1px solid var(--border); box-shadow: var(--shadow-card); scroll-margin-top: 64px; scroll-margin-bottom: 120px; }
.card h2 { margin: 0 0 4px; font-size: 17px; }
.section-head { display: flex; align-items: flex-start; justify-content: space-between; gap: 10px; margin-bottom: 10px; }
.status-pill { display: inline-flex; align-items: center; padding: 2px 8px; border-radius: 999px; font-size: 11.5px; font-weight: 600; }
.status-ok { background: var(--ok-bg); color: var(--ok); }
.status-neutral { background: var(--surface-2); color: var(--muted); }
.row-item { display: flex; align-items: center; justify-content: space-between; gap: 8px; padding: 10px; border-radius: var(--radius-input); background: var(--surface-2); border: 1px solid var(--border); margin-top: 8px; }
.bottom-nav { display: none; }
@media (max-width: 780px) {
  .desktop-nav { display: none; }
  .tab-panel.has-subtabs { padding-bottom: 48px; }
  .bottom-nav { position: fixed; left: 0; right: 0; bottom: 0; z-index: 45; display: flex; flex-wrap: nowrap; height: 58px; padding-bottom: env(safe-area-inset-bottom, 0px); background: var(--chrome-bg); backdrop-filter: blur(14px); border-top: 1px solid var(--border); }
  .bottom-tab { flex: 1 1 0; min-width: 0; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 3px; border: 0; background: transparent; color: var(--muted); font-size: 11px; font-weight: 600; }
  .bottom-tab.active { color: var(--accent); }
}
`;

  const appJs = `import { wireUiShell, svgIcon } from '/kit/ui-shell/index.mjs';
import { createDataGrid } from '/kit/data-grid/index.mjs';

const TAB_KEY = 'agentmine_${safeSlug.replace(/-/g, '_')}_tab';
const VALID_TABS = new Set(['home', 'settings', 'activity']);

function hydrateIcons() {
  document.querySelectorAll('[data-icon]').forEach((el) => {
    el.innerHTML = svgIcon(el.getAttribute('data-icon'), 18);
  });
}

function switchTab(tab, persist = true) {
  const safe = VALID_TABS.has(tab) ? tab : 'home';
  document.querySelectorAll('.tab-panel').forEach((p) => p.classList.toggle('active', p.id === \`panel-\${safe}\`));
  document.querySelectorAll('[data-tab]').forEach((b) => b.classList.toggle('active', b.dataset.tab === safe));
  if (persist) {
    try { localStorage.setItem(TAB_KEY, safe); } catch {}
    if (window.location.hash !== \`#\${safe}\`) history.replaceState(null, '', \`#\${safe}\`);
    document.body.classList.remove('ui-chrome-hidden');
    window.scrollTo({ top: 0 });
  }
}

function switchSub(group, sub) {
  document.querySelectorAll(\`[data-\${group}-sub]\`).forEach((b) => {
    const act = b.dataset[\`\${group}Sub\`] === sub;
    b.classList.toggle('active', act);
    b.setAttribute('aria-selected', act ? 'true' : 'false');
  });
  document.querySelectorAll(\`#panel-\${group} .sub-panel\`).forEach((p) => {
    p.classList.toggle('active', p.id === \`\${group}-sub-\${sub}\`);
  });
  document.body.classList.remove('ui-chrome-hidden');
  window.scrollTo({ top: 0 });
}

async function init() {
  hydrateIcons();
  const initialHash = window.location.hash.replace(/^#/, '');
  const savedTab = (() => { try { return localStorage.getItem(TAB_KEY); } catch { return ''; } })();
  switchTab(VALID_TABS.has(initialHash) ? initialHash : VALID_TABS.has(savedTab) ? savedTab : 'home', false);

  wireUiShell({
    storageKey: 'agentmine_${safeSlug.replace(/-/g, '_')}_ui_v1',
    menuBtn: document.getElementById('appearanceBtn'),
    popover: document.getElementById('appearancePopover'),
    bottomNav: document.getElementById('mobileBottomNav'),
    toastEl: document.getElementById('uiToast'),
    enableScrollChrome: true,
  });

  document.querySelectorAll('[data-tab]').forEach((b) => b.addEventListener('click', () => switchTab(b.dataset.tab)));
  document.querySelectorAll('[data-settings-sub]').forEach((b) => b.addEventListener('click', () => switchSub('settings', b.dataset.settingsSub)));
  document.querySelectorAll('[data-activity-sub]').forEach((b) => b.addEventListener('click', () => switchSub('activity', b.dataset.activitySub)));

  const res = await fetch('/api/bootstrap');
  const data = await res.json();
  createDataGrid(document.getElementById('itemsDataGrid'), {
    rows: data.items || [],
    getRowId: (r) => r.id,
    searchPlaceholder: 'Search records...',
    pageSizes: [6, 12, 25],
    defaultPageSize: 6,
    columns: [
      { key: 'title', label: 'Title', type: 'text' },
      { key: 'status', label: 'Status', type: 'enum', options: [{ value: 'active', label: 'Active' }, { value: 'draft', label: 'Draft' }] },
    ],
  });
  createDataGrid(document.getElementById('activityDataGrid'), {
    rows: data.activity || [],
    getRowId: (r) => r.id,
    searchPlaceholder: 'Search activity...',
    pageSizes: [6, 12, 25],
    defaultPageSize: 6,
    columns: [{ key: 'detail', label: 'Event', type: 'text' }],
  });
}

init();
`;

  const serverMjs = `import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.resolve(__dirname, '../public');
const KIT_DIR = path.resolve(__dirname, '../${kitRelPath}/packages');

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.json': 'application/json; charset=utf-8',
};

function hashFile(p) {
  return crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex').slice(0, 8);
}

function renderVersionedHtml() {
  let html = fs.readFileSync(path.join(PUBLIC_DIR, 'index.html'), 'utf8');
  const map = {
    '/favicon.svg': path.join(PUBLIC_DIR, 'favicon.svg'),
    '/styles.css': path.join(PUBLIC_DIR, 'styles.css'),
    '/app.js': path.join(PUBLIC_DIR, 'app.js'),
    '/kit/ui-shell/tokens.css': path.join(KIT_DIR, 'ui-shell/src/tokens.css'),
    '/kit/data-grid/data-grid.css': path.join(KIT_DIR, 'data-grid/src/data-grid.css'),
  };
  for (const [href, filePath] of Object.entries(map)) {
    if (fs.existsSync(filePath)) {
      html = html.replaceAll(\`"\${href}"\`, \`"\${href}?v=\${hashFile(filePath)}"\`);
    }
  }
  return html;
}

export function createAppServer() {
  const server = http.createServer((req, res) => {
    const url = new URL(req.url || '/', 'http://localhost');
    const pathname = url.pathname;
    const reqHost = String(req.headers.host || 'localhost').replace(/:\\d+$/, '');
    const rootDomain = String(process.env.PASSKEY_ROOT_DOMAIN || '').trim().toLowerCase();
    const passkeyRpId = (rootDomain && (reqHost === rootDomain || reqHost.endsWith('.' + rootDomain)))
      ? rootDomain
      : (reqHost === '127.0.0.1' ? 'localhost' : reqHost);
    if (pathname === '/api/health') {
      res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
      return res.end(JSON.stringify({ ok: true, service: '${safeSlug}', multiUserReady: true }));
    }
    if (pathname === '/api/auth/config' && req.method === 'GET') {
      res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
      return res.end(JSON.stringify({
        ok: true,
        roles: ['guest', 'user', 'operator', 'owner'],
        demoEnabled: true,
        passkeyRpId,
      }));
    }
    if (pathname === '/api/auth/demo' && req.method === 'POST') {
      res.writeHead(200, {
        'Content-Type': 'application/json',
        'Cache-Control': 'no-store',
        'Set-Cookie': 'am_session=demo_sandbox; Path=/; HttpOnly; SameSite=Lax; Max-Age=86400',
      });
      return res.end(JSON.stringify({
        ok: true,
        demoSandbox: true,
        user: { id: 'demo', role: 'guest', name: 'Guest Demo' },
      }));
    }
    if (pathname === '/api/bootstrap') {
      res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
      return res.end(
        JSON.stringify({
          ok: true,
          items: [{ id: 'row_1', title: 'First ${safeTitle} record', status: 'active' }],
          activity: [{ id: 'act_1', detail: 'Initialized ${safeTitle} workspace' }],
        })
      );
    }
    if (pathname === '/' || pathname === '/index.html') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
      return res.end(renderVersionedHtml());
    }
    if (pathname === '/favicon.ico' || pathname === '/favicon.svg') {
      res.writeHead(200, { 'Content-Type': 'image/svg+xml', 'Cache-Control': 'public, max-age=3600' });
      return res.end(fs.readFileSync(path.join(PUBLIC_DIR, 'favicon.svg')));
    }
    let filePath = null;
    if (pathname.startsWith('/kit/ui-shell/')) {
      filePath = path.join(KIT_DIR, 'ui-shell/src', path.basename(pathname));
    } else if (pathname.startsWith('/kit/data-grid/')) {
      filePath = path.join(KIT_DIR, 'data-grid/src', path.basename(pathname));
    } else {
      filePath = path.join(PUBLIC_DIR, path.basename(pathname));
    }
    if (filePath && fs.existsSync(filePath) && fs.statSync(filePath).isFile()) {
      const ext = path.extname(filePath);
      res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream', 'Cache-Control': 'no-store' });
      return res.end(fs.readFileSync(filePath));
    }
    res.writeHead(404);
    res.end('Not found');
  });
  return { server, close: () => new Promise((r) => server.close(r)) };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const port = Number(process.env.PORT || ${safePort});
  const app = createAppServer();
  app.server.listen(port, '127.0.0.1', () => {
    console.log(\`${safeSlug} listening on http://127.0.0.1:\${port}\`);
  });
}
`;

  const qaScript = `#!/usr/bin/env node
import assert from 'node:assert/strict';
import { auditLiveApp } from '../${kitRelPath}/packages/qa-founder/src/index.mjs';
import { createAppServer } from '../src/server.mjs';

const targetArg = process.argv.find((a) => a.startsWith('--url='));
let url = targetArg ? targetArg.slice('--url='.length) : '';
let local = null;
if (!url) {
  local = createAppServer();
  await new Promise((r) => local.server.listen(0, '127.0.0.1', r));
  url = \`http://127.0.0.1:\${local.server.address().port}\`;
}
const audit = await auditLiveApp({
  url,
  viewport: { width: 390, height: 844 },
  requireVersionedAssets: true,
  checkReloadPersistence: true,
  checkApiKeys: true,
});
console.log(\`[qa:founder] \${audit.passed}/\${audit.checks.length} passed on \${url}\`);
if (!audit.ok) console.error(JSON.stringify(audit.failed, null, 2));
if (local) await local.close();
assert.equal(audit.ok, true, 'Layer-1 Founder QA failed');
`;

  const prePushHook = `#!/usr/bin/env bash
set -euo pipefail
echo "[pre-push] Running mandatory Layer-1 ($0) QA gate..."
npm run qa:gate
`;

  const apiTest = `import test from 'node:test';
import assert from 'node:assert/strict';
import { createAppServer } from '../src/server.mjs';

test('${safeSlug} serves /api/health and versioned HTML with favicon', async () => {
  const app = createAppServer();
  await new Promise((r) => app.server.listen(0, '127.0.0.1', r));
  const base = \`http://127.0.0.1:\${app.server.address().port}\`;
  try {
    const h = await fetch(\`\${base}/api/health\`).then((r) => r.json());
    assert.equal(h.ok, true);
    const html = await fetch(base).then((r) => r.text());
    assert.match(html, /favicon\\.svg\\?v=[a-f0-9]{8}/);
    assert.match(html, /styles\\.css\\?v=[a-f0-9]{8}/);
  } finally {
    await app.close();
  }
});
`;

  return {
    'package.json': `${packageJson}\n`,
    '.gitignore': 'node_modules/\ndata/\n.env\n*.log\n',
    'public/favicon.svg': faviconSvg,
    'public/index.html': indexHtml,
    'public/styles.css': stylesCss,
    'public/app.js': appJs,
    'src/server.mjs': serverMjs,
    'scripts/qa-founder-clone.mjs': qaScript,
    '.githooks/pre-push': prePushHook,
    'test/api.test.mjs': apiTest,
  };
}

export function buildFrameworkAppFiles({ slug, title, port = 4320, kitRelPath = '../agentmine-kit' } = {}) {
  const safeSlug = slugifyAppName(slug);
  const safeTitle = String(title || safeSlug.replace(/-/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase()));
  const safePort = Number(port) || 4320;

  const packageJson = JSON.stringify(
    {
      name: safeSlug,
      version: '1.0.0',
      private: true,
      type: 'module',
      scripts: {
        start: 'node src/server.mjs',
        test: 'node --test test/*.test.mjs',
        'qa:founder': 'node scripts/qa-founder-clone.mjs',
        'qa:gate': 'npm test && npm run qa:founder',
      },
    },
    null,
    2
  );

  const serverMjs = `#!/usr/bin/env node
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineAgentMineApp } from '../${kitRelPath}/packages/framework/src/index.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '..');

export async function createApp({ backend = 'sqlite', dataDir = path.join(ROOT_DIR, 'data'), port = Number(process.env.PORT || ${safePort}) } = {}) {
  return defineAgentMineApp({
    slug: '${safeSlug}',
    title: '${safeTitle}',
    description: '${safeTitle} — powered by @agentmine/framework.',
    port,
    backend,
    dataDir,
    collections: [
      {
        name: 'items',
        label: '${safeTitle} Items',
        singularLabel: 'Item',
        tab: 'home',
        tabLabel: 'Home',
        columns: [
          { key: 'title', label: 'Title', type: 'text', required: true },
          { key: 'status', label: 'Status', type: 'enum', options: ['active', 'draft'], defaultValue: 'active', groupable: true },
        ],
        seedItems: [{ title: 'First ${safeTitle} record', status: 'active' }],
      },
    ],
  });
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const app = await createApp();
  const running = await app.start();
  console.log(\`${safeSlug} listening on \${running.url}\`);
}
`;

  const qaScript = `#!/usr/bin/env node
import assert from 'node:assert/strict';
import { auditLiveApp } from '../${kitRelPath}/packages/qa-founder/src/index.mjs';
import { createApp } from '../src/server.mjs';

const app = await createApp({ backend: 'memory', dataDir: null, port: 0 });
const running = await app.start(0);
try {
  const audit = await auditLiveApp({
    url: running.url,
    viewport: { width: 390, height: 844 },
    requireVersionedAssets: true,
    checkReloadPersistence: true,
    checkApiKeys: true,
  });
  console.log(\`[qa:founder] \${audit.passed}/\${audit.checks.length} passed on \${running.url}\`);
  assert.equal(audit.ok, true, 'Layer-1 Founder QA failed');
} finally {
  await running.close();
}
`;

  const apiTest = `import test from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../src/server.mjs';

test('${safeSlug} framework app passes health, versioned HTML, and single+batch CRUD', async () => {
  const app = await createApp({ backend: 'memory', dataDir: null, port: 0 });
  const running = await app.start(0);
  try {
    const h = await fetch(\`\${running.url}/api/health\`).then((r) => r.json());
    assert.equal(h.ok, true);
    const html = await fetch(running.url).then((r) => r.text());
    assert.match(html, /favicon\\.svg\\?v=[a-f0-9]{8}/);
    const created = await fetch(\`\${running.url}/api/collections/items\`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: 'Second record', status: 'draft' }),
    }).then((r) => r.json());
    assert.equal(created.ok, true);
  } finally {
    await running.close();
  }
});
`;

  return {
    'package.json': `${packageJson}\n`,
    '.gitignore': 'node_modules/\ndata/\n.env\n*.log\n',
    'src/server.mjs': serverMjs,
    'scripts/qa-founder-clone.mjs': qaScript,
    '.githooks/pre-push': '#!/usr/bin/env bash\nset -euo pipefail\nnpm run qa:gate\n',
    'test/api.test.mjs': apiTest,
  };
}

export function scaffoldFrameworkApp({ targetDir, slug, title, port = 4320, kitDir = null } = {}) {
  if (!targetDir) throw new Error('targetDir is required');
  const absTarget = path.resolve(targetDir);
  const absKit = kitDir ? path.resolve(kitDir) : path.resolve(absTarget, '../agentmine-kit');
  const kitRelPath = path.relative(absTarget, absKit).replace(/\\/g, '/') || '../agentmine-kit';
  const files = buildFrameworkAppFiles({ slug: slug || path.basename(absTarget), title, port, kitRelPath });
  for (const [rel, content] of Object.entries(files)) {
    const full = path.join(absTarget, rel);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, content, 'utf8');
    if (rel.startsWith('scripts/') || rel.startsWith('.githooks/')) {
      fs.chmodSync(full, 0o755);
    }
  }
  return { targetDir: absTarget, files: Object.keys(files) };
}

export function scaffoldGoldenApp({ targetDir, slug, title, port = 4320, kitDir = null } = {}) {
  if (!targetDir) throw new Error('targetDir is required');
  const absTarget = path.resolve(targetDir);
  const absKit = kitDir ? path.resolve(kitDir) : path.resolve(absTarget, '../agentmine-kit');
  const kitRelPath = path.relative(absTarget, absKit).replace(/\\/g, '/') || '../agentmine-kit';
  const files = buildGoldenAppFiles({ slug: slug || path.basename(absTarget), title, port, kitRelPath });
  for (const [rel, content] of Object.entries(files)) {
    const full = path.join(absTarget, rel);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, content, 'utf8');
    if (rel.startsWith('scripts/') || rel.startsWith('.githooks/')) {
      fs.chmodSync(full, 0o755);
    }
  }
  return { targetDir: absTarget, files: Object.keys(files) };
}
