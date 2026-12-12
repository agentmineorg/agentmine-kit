/**
 * @agentmine/framework — Unified Declarative Layer-1 ($0) AgentMine Web Framework
 *
 * Composes all AgentMine Layer-1 foundations into one minimal-token `defineAgentMineApp(spec)`:
 *  - @agentmine/server-kit (HTTP, SSR am_ui pre-paint, SHA-256 ?v=, SSE, /llms.txt, /SKILL.md)
 *  - @agentmine/auth-sdk (SSO, isolated QA-bot, RBAC, closed-vocabulary modes)
 *  - @agentmine/secrets-local (AES-256-GCM encrypted BYOK keys, masked status only)
 *  - @agentmine/crud-store (Memory/JSON/SQLite single + batch CRUD + Undo + export)
 *  - @agentmine/data-grid (SQL-for-humans UI + built-in Create/Edit/Batch/Undo modals)
 *  - @agentmine/ui-shell (6 skins x 2 themes x 2 hands, scroll chrome, thumb-zone sub-tabs)
 *  - @agentmine/autonomy-core (CausalAuditLedger + AutonomyModeController)
 *  - @agentmine/ai-router (Strict L1/L2/L3 router + distillation + token savings telemetry)
 *  - @agentmine/site-intelligence (Site adapters + ARIA extractor + Time-Series tracker)
 */

import crypto from 'node:crypto';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  CAPABILITIES,
  DEFAULT_OWNER_ID,
  QA_OWNER_ID,
  authorizeAction,
  createPrincipalResolver,
} from '../../auth-sdk/src/index.mjs';
import { AutonomyModeController, CausalAuditLedger } from '../../autonomy-core/src/index.mjs';
import { createLayeredRouter, createModelRegistry } from '../../ai-router/src/index.mjs';
import { createCrudCollection, createCrudHttpHandler } from '../../crud-store/src/index.mjs';
import { createMcpToolkit } from '../../mcp-kit/src/index.mjs';
import { createEncryptedKeyStore } from '../../secrets-local/src/index.mjs';
import {
  buildLlmsTxt,
  buildSkillMarkdown,
  createSseEventBus,
  hashFileShort,
  readJson,
  renderVersionedHtmlString,
  sendJson,
  serveKitAsset,
} from '../../server-kit/src/index.mjs';
import {
  createSiteAdapterRegistry,
  createTimeSeriesTracker,
  extractSiteIntelligence,
} from '../../site-intelligence/src/index.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_KIT_PACKAGES_DIR = path.resolve(HERE, '..', '..');

const DEFAULT_FAVICON_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">
  <rect width="64" height="64" rx="16" fill="#0f1419"/>
  <circle cx="32" cy="32" r="14" fill="none" stroke="#38a8f5" stroke-width="6"/>
  <circle cx="32" cy="32" r="5" fill="#38a8f5"/>
</svg>\n`;

function escapeHtml(str) {
  return String(str ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

function buildAppHtml(spec) {
  const safeSlug = String(spec.slug || 'agentmine-app');
  const safeTitle = escapeHtml(spec.title || 'AgentMine App');
  const safeDesc = escapeHtml(spec.description || 'Powered by @agentmine/framework.');
  const storageKey = `agentmine_${safeSlug.replace(/[^a-z0-9]/gi, '_')}_ui_v1`;
  const collections = Array.isArray(spec.collections) ? spec.collections : [];
  const intelEnabled = spec.siteIntelligence?.enabled !== false;

  const primaryCollection = collections[0] || { name: 'items', label: 'Items', tab: 'home', icon: 'check', description: spec.description || 'Powered by @agentmine/framework.' };
  const primaryTabId = primaryCollection.tab || 'home';
  const primaryTabLabel = escapeHtml(primaryCollection.tabLabel || primaryCollection.label || 'Home');
  const primaryIcon = primaryCollection.icon || 'check';

  const navTabs = [
    { id: primaryTabId, label: primaryTabLabel, icon: primaryIcon },
    ...(intelEnabled ? [{ id: 'intel', label: 'Site Intel', icon: 'globe' }] : []),
    { id: 'activity', label: 'Activity', icon: 'activity' },
    { id: 'settings', label: 'Settings', icon: 'sliders' },
  ];

  const desktopNavHtml = navTabs
    .map((t, idx) => `<button type="button" class="nav-pill${idx === 0 ? ' active' : ''}" data-tab="${t.id}">${t.label}</button>`)
    .join('\n      ');

  const mobileNavHtml = navTabs
    .map((t, idx) => `<button type="button" class="bottom-tab${idx === 0 ? ' active' : ''}" data-tab="${t.id}"><span data-icon="${t.icon}"></span><span class="bottom-label">${t.label}</span></button>`)
    .join('\n    ');

  const extraCollectionsHtml = collections
    .slice(1)
    .map(
      (c) => `
      <div class="card">
        <div class="section-head">
          <div>
            <h2>${escapeHtml(c.label || c.name)}</h2>
            ${c.description ? `<p class="muted">${escapeHtml(c.description)}</p>` : ''}
          </div>
        </div>
        <div id="grid-${escapeHtml(c.name)}"></div>
      </div>`
    )
    .join('\n');

  const intelPanelHtml = intelEnabled
    ? `
    <section id="panel-intel" class="tab-panel has-subtabs" aria-label="Site Intelligence">
      <div class="ui-subtab-bar" data-subtab-bar="intel">
        <div class="ui-subtab-list" role="tablist" aria-label="Site Intelligence sections">
          <button type="button" class="ui-subtab active" role="tab" aria-selected="true" data-intel-sub="series"><span>Tracked</span></button>
          <button type="button" class="ui-subtab" role="tab" aria-selected="false" data-intel-sub="adapters"><span>Site Rules</span></button>
          <button type="button" class="ui-subtab" role="tab" aria-selected="false" data-intel-sub="tester"><span>Test</span></button>
        </div>
      </div>

      <div id="intel-sub-series" class="sub-panel active">
        <div class="card">
          <div class="section-head">
            <div>
              <h2>Longitudinal Tracking</h2>
              <p class="muted">Track post, video, account, and repository metrics over time with velocity and breakout scoring.</p>
            </div>
          </div>
          <div id="timeSeriesGrid"></div>
        </div>
      </div>

      <div id="intel-sub-adapters" class="sub-panel">
        <div class="card">
          <div class="section-head">
            <div>
              <h2>Custom Site Adapters</h2>
              <p class="muted">Declarative browser-extension rules per website — zero code required to add a new site.</p>
            </div>
          </div>
          <div id="siteAdaptersGrid"></div>
        </div>
      </div>

      <div id="intel-sub-tester" class="sub-panel">
        <div class="card">
          <h2>Test Extractor</h2>
          <p class="muted">Verify how Layer-1 site adapters parse metrics and guard against login walls at $0 tokens.</p>
          <div class="fw-stack">
            <input id="extractUrlInput" class="fw-input" type="text" placeholder="https://x.com/home" value="https://x.com/home" aria-label="Target URL" />
            <textarea id="extractTextInput" class="fw-textarea" placeholder="Paste sample post text with metrics (e.g. 14.2K views 420 likes 38 replies)..." aria-label="Sample text">@agentmine shipped a minimal-token web framework — 18.4K views 620 likes 44 replies 190 bookmarks</textarea>
            <div class="fw-row">
              <button type="button" id="runExtractBtn" class="fw-btn fw-btn-primary">Run Layer-1 Extractor</button>
            </div>
            <p id="extractOutput" class="muted">Ready to inspect.</p>
          </div>
        </div>
      </div>
    </section>`
    : '';

  return `<!DOCTYPE html>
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
          var raw = localStorage.getItem('${storageKey}');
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
  <link rel="stylesheet" href="/kit/framework/styles.css" />
</head>
<body>
  <header class="top-bar ui-top-bar">
    <div class="top-bar-brand">
      <span class="brand-dot" aria-hidden="true"></span>
      <span class="brand-name">${safeTitle}</span>
      <span id="roleStatusPill" class="status-pill status-ok">Owner</span>
    </div>
    <nav class="desktop-nav" aria-label="Main navigation">
      ${desktopNavHtml}
    </nav>
    <div class="top-bar-actions">
      <button type="button" id="appearanceBtn" class="icon-btn" title="Appearance and role" aria-label="Appearance and role" aria-expanded="false" aria-controls="appearancePopover"><span data-icon="sliders"></span></button>
    </div>
  </header>

  <aside id="appearancePopover" class="popover ui-popover hidden" role="dialog" aria-label="Appearance and role settings">
    <div class="popover-section">
      <span class="popover-label">Role Preview</span>
      <div class="seg-row-3">
        <button type="button" class="seg-btn active" data-set-role="owner">Owner</button>
        <button type="button" class="seg-btn" data-set-role="operator">Operator</button>
        <button type="button" class="seg-btn" data-set-role="viewer">Viewer</button>
      </div>
    </div>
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
    <section id="panel-${primaryTabId}" class="tab-panel active" aria-label="${primaryTabLabel}">
      <div id="overviewKpis" class="kpi-strip"></div>
      <div class="card">
        <div class="section-head">
          <div>
            <h2>${escapeHtml(primaryCollection.label || spec.title || 'AgentMine App')}</h2>
            <p class="muted">${escapeHtml(primaryCollection.description || spec.description || 'Powered by @agentmine/framework.')}</p>
          </div>
        </div>
        <div id="grid-${escapeHtml(primaryCollection.name)}"></div>
      </div>
      ${extraCollectionsHtml}
    </section>

    ${intelPanelHtml}

    <section id="panel-activity" class="tab-panel has-subtabs" aria-label="Activity">
      <div class="ui-subtab-bar" data-subtab-bar="activity">
        <div class="ui-subtab-list" role="tablist" aria-label="Activity sections">
          <button type="button" class="ui-subtab active" role="tab" aria-selected="true" data-activity-sub="log"><span>Activity Log</span></button>
          <button type="button" class="ui-subtab" role="tab" aria-selected="false" data-activity-sub="quality"><span>Quality</span></button>
        </div>
      </div>

      <div id="activity-sub-log" class="sub-panel active">
        <div id="telemetryKpis" class="kpi-strip"></div>
        <div class="card">
          <h2>Activity Log</h2>
          <p class="muted">Every single and batch change is logged with causal traceability.</p>
          <div id="auditDataGrid"></div>
        </div>
      </div>

      <div id="activity-sub-quality" class="sub-panel">
        <div class="card">
          <h2>Three-Layer Architecture</h2>
          <p class="muted">Layer 1 ($0 deterministic code) handles UI, storage, extraction, and validation. Layer 2 runs non-autoregressive classifiers only. Layer 3 invokes generative models on demand with budget caps and distillation back to Layer 1.</p>
          <div class="fw-stack">
            <div class="row-item"><strong>Layer 1 · Deterministic ($0)</strong><span class="status-pill status-ok">Active</span></div>
            <div class="row-item"><strong>Layer 2 · Non-Autoregressive ML</strong><span class="status-pill status-ok">Boundary Enforced</span></div>
            <div class="row-item"><strong>Layer 3 · Generative Models</strong><span class="status-pill status-neutral">Capped &amp; Cached</span></div>
          </div>
        </div>
      </div>
    </section>

    <section id="panel-settings" class="tab-panel has-subtabs" aria-label="Settings">
      <div class="ui-subtab-bar" data-subtab-bar="settings">
        <div class="ui-subtab-list" role="tablist" aria-label="Settings sections">
          <button type="button" class="ui-subtab active" role="tab" aria-selected="true" data-settings-sub="workspace"><span>Workspace</span></button>
          <button type="button" class="ui-subtab" role="tab" aria-selected="false" data-settings-sub="keys"><span>API Keys</span></button>
        </div>
      </div>

      <div id="settings-sub-workspace" class="sub-panel active">
        <div id="workspaceModeCard" class="card"></div>
      </div>

      <div id="settings-sub-keys" class="sub-panel">
        <div class="card" id="apiKeysCard" data-api-keys-panel="true">
          <h2>API Keys</h2>
          <p class="muted">Keys are stored with AES-256-GCM encryption and never displayed in full.</p>
          <div id="apiKeysList" class="fw-stack"></div>
        </div>
      </div>
    </section>
  </main>

  <nav id="mobileBottomNav" class="bottom-nav ui-bottom-nav" aria-label="Mobile navigation">
    ${mobileNavHtml}
  </nav>

  <div id="uiToast" class="ui-hand-toast" role="status" aria-live="polite"></div>
  <script type="module" src="/app-boot.js"></script>
</body>
</html>`;
}

/**
 * Compiles a minimal declarative AgentMine App Specification into a full-stack,
 * QA-verified, Layer-1-first web application server + client runtime.
 */
export async function defineAgentMineApp(spec = {}) {
  const slug = String(spec.slug || 'agentmine-app').toLowerCase().replace(/[^a-z0-9-]+/g, '-');
  const title = String(spec.title || 'AgentMine App');
  const description = String(spec.description || 'Autonomous Layer-1 web app powered by @agentmine/framework.');
  const port = Number(spec.port || 4320);
  const backend = spec.backend || 'memory';
  const dataDir = spec.dataDir ? path.resolve(spec.dataDir) : null;
  const kitPackagesDir = spec.kitPackagesDir ? path.resolve(spec.kitPackagesDir) : DEFAULT_KIT_PACKAGES_DIR;
  const faviconSvg = spec.faviconSvg || DEFAULT_FAVICON_SVG;

  const authResolver = createPrincipalResolver({
    appName: title,
    ...(spec.auth || {}),
  });
  const autonomyMode = new AutonomyModeController(spec.autonomyMode || 'autonomous');
  const auditLedger = new CausalAuditLedger({
    filePath: dataDir ? path.join(dataDir, 'audit-ledger.json') : null,
    maxEntries: 300,
  });
  const aiRouter = createLayeredRouter(spec.aiRouter || {});
  const modelRegistry = createModelRegistry();
  const sseBus = createSseEventBus({ heartbeatMs: spec.sseHeartbeatMs ?? 25_000 });
  const keyStore = createEncryptedKeyStore({
    filePath: dataDir ? path.join(dataDir, 'api-keys.enc.json') : null,
    masterKeyPath: dataDir ? path.join(dataDir, '.keys.master') : null,
    env: spec.env || process.env,
  });

  // Site Intelligence registry + longitudinal tracker
  const siteRegistry = createSiteAdapterRegistry();
  for (const extraAdapter of spec.siteIntelligence?.seedAdapters || []) {
    siteRegistry.register(extraAdapter);
  }
  const tracker = createTimeSeriesTracker({
    filePath: dataDir ? path.join(dataDir, 'time-series.json') : null,
  });
  if (tracker.listEntities().length === 0 && Array.isArray(spec.siteIntelligence?.seedSnapshots)) {
    for (const snap of spec.siteIntelligence.seedSnapshots) {
      tracker.recordSnapshot(snap);
    }
  }

  // Instantiate all declared CRUD collections
  const collectionSpecs = Array.isArray(spec.collections) && spec.collections.length > 0
    ? spec.collections
    : [
        {
          name: 'items',
          label: 'Items',
          tab: 'home',
          columns: [
            { key: 'title', label: 'Title', type: 'text', required: true },
            { key: 'status', label: 'Status', type: 'enum', options: ['active', 'draft'], defaultValue: 'active' },
          ],
          seedItems: [{ title: `First ${title} record`, status: 'active' }],
        },
      ];

  const collections = new Map();
  const crudHandlers = new Map();
  for (const colSpec of collectionSpecs) {
    const col = await createCrudCollection({
      name: colSpec.name,
      idPrefix: colSpec.idPrefix || colSpec.name.slice(0, 3),
      columns: colSpec.columns || [],
      backend,
      filePath: dataDir
        ? path.join(dataDir, backend === 'sqlite' ? `${slug}.sqlite` : `${colSpec.name}.json`)
        : null,
      seedItems: colSpec.seedItems || [],
      onMutate({ collection, event, ownerId, payload }) {
        auditLedger.record({
          title: `${collection}: ${event.replace(/_/g, ' ')}`,
          causalLink: `${collection} (${payload?.count ? `${payload.count} items` : payload?.title || payload?.id || 'record'})`,
          layer: 'L1',
        });
        sseBus.emit(ownerId, 'collection_mutated', { collection, event });
      },
    });
    collections.set(colSpec.name, { spec: colSpec, store: col });
    crudHandlers.set(
      colSpec.name,
      createCrudHttpHandler(col, {
        basePath: `/api/collections/${colSpec.name}`,
        readJson,
        sendJson,
      })
    );
  }

  if (auditLedger.list({ pageSize: 1 }).total === 0) {
    auditLedger.record({
      title: `Initialized ${title}`,
      causalLink: `Booted @agentmine/framework with ${collectionSpecs.length} collection(s) on Layer 1 ($0).`,
      layer: 'L1',
    });
  }

  const rawHtml = buildAppHtml({ ...spec, slug, title, description, collections: collectionSpecs });
  const bootJs = `import { bootAgentMineApp } from '/kit/framework/client.mjs';\nbootAgentMineApp({ slug: ${JSON.stringify(slug)} });\n`;
  const bootJsHash = crypto.createHash('sha256').update(bootJs).digest('hex').slice(0, 8);
  const faviconHash = crypto.createHash('sha256').update(faviconSvg).digest('hex').slice(0, 8);

  const endpoints = [
    { method: 'GET', path: '/api/health', summary: 'Service health and composed package manifest' },
    { method: 'GET', path: '/api/bootstrap', summary: 'Initial app payload, collections, and telemetry' },
    ...collectionSpecs.flatMap((c) => [
      { method: 'GET', path: `/api/collections/${c.name}`, summary: `List/filter/sort/paginate ${c.label || c.name}` },
      { method: 'POST', path: `/api/collections/${c.name}`, summary: `Create single ${c.singularLabel || c.name}` },
      { method: 'POST', path: `/api/collections/${c.name}/bulk`, summary: `Batch create/update/delete ${c.label || c.name}` },
      { method: 'POST', path: `/api/collections/${c.name}/undo`, summary: `Undo last mutation on ${c.label || c.name}` },
      { method: 'GET', path: `/api/collections/${c.name}/export?format=csv`, summary: `Export ${c.label || c.name} to CSV/JSON` },
    ]),
    { method: 'GET', path: '/api/intelligence/overview', summary: 'List Site Adapters & tracked time-series entities' },
    { method: 'POST', path: '/api/intelligence/extract', summary: 'Run Layer-1 Site Adapter extraction on URL + snapshot/text' },
    { method: 'POST', path: '/api/intelligence/series', summary: 'Record a new longitudinal metric snapshot' },
    { method: 'GET', path: '/api/telemetry', summary: '3-layer execution & token savings metrics' },
    { method: 'GET', path: '/api/events', summary: 'Server-Sent Events realtime updates stream' },
    { method: 'POST', path: '/mcp', summary: 'Streamable HTTP Model Context Protocol (MCP) JSON-RPC endpoint' },
  ];

  // Auto-generate zero-dep Streamable HTTP MCP server exposing every collection + Site Intel + Telemetry!
  const mcpToolkit = createMcpToolkit({ name: slug, version: '1.0.0' });
  for (const [colName, { spec: colSpec, store }] of collections.entries()) {
    mcpToolkit.registerTool({
      name: `${colName}_list`,
      description: `Query, filter, sort, and paginate ${colSpec.label || colName}.`,
      inputSchema: {
        type: 'object',
        properties: {
          search: { type: 'string' },
          page: { type: 'number' },
          pageSize: { type: 'number' },
          groupBy: { type: 'string' },
        },
      },
      handler: async (args, { ownerId }) => store.list({ ownerId, ...args }),
    });
    mcpToolkit.registerTool({
      name: `${colName}_create`,
      description: `Create a new record in ${colSpec.label || colName}.`,
      inputSchema: { type: 'object', properties: { record: { type: 'object' } }, required: ['record'] },
      handler: async (args, { ownerId, checkPermission }) => {
        const perm = checkPermission(CAPABILITIES.WRITE);
        if (!perm.allowed) throw new Error(perm.reason);
        return store.create(args.record || args, { ownerId });
      },
    });
    mcpToolkit.registerTool({
      name: `${colName}_bulk`,
      description: `Execute batch create, update, or delete on ${colSpec.label || colName}.`,
      inputSchema: {
        type: 'object',
        properties: {
          action: { type: 'string', enum: ['create', 'update', 'delete'] },
          ids: { type: 'array', items: { type: 'string' } },
          patch: { type: 'object' },
          items: { type: 'array', items: { type: 'object' } },
        },
        required: ['action'],
      },
      handler: async (args, { ownerId, checkPermission }) => {
        const perm = checkPermission(CAPABILITIES.BULK_MUTATE);
        if (!perm.allowed) throw new Error(perm.reason);
        if (args.action === 'create') return store.bulkCreate(args.items || [], { ownerId });
        if (args.action === 'update') return store.bulkUpdate(args.ids || [], args.patch || {}, { ownerId });
        if (args.action === 'delete') return store.bulkDelete(args.ids || [], { ownerId });
        throw new Error(`Unsupported bulk action "${args.action}".`);
      },
    });
    mcpToolkit.registerTool({
      name: `${colName}_undo`,
      description: `Undo the last single or batch mutation on ${colSpec.label || colName}.`,
      inputSchema: { type: 'object', properties: {} },
      handler: async (_, { ownerId, checkPermission }) => {
        const perm = checkPermission(CAPABILITIES.WRITE);
        if (!perm.allowed) throw new Error(perm.reason);
        return store.undo({ ownerId });
      },
    });
  }
  mcpToolkit.registerTool({
    name: 'site_intel_extract',
    description: 'Run Layer-1 ($0) Site Adapter extraction on a URL + sample text/snapshot.',
    inputSchema: { type: 'object', properties: { url: { type: 'string' }, text: { type: 'string' } } },
    handler: async (args) => extractSiteIntelligence({ nodes: [{ role: 'article', name: String(args.text || '') }] }, { url: args.url || '', registry: siteRegistry }),
  });
  mcpToolkit.registerTool({
    name: 'telemetry_status',
    description: 'Inspect 3-layer execution ratio, zero-cost share, and token savings.',
    inputSchema: { type: 'object', properties: {} },
    handler: async () => ({ autonomyMode: autonomyMode.mode, router: aiRouter.getMetrics() }),
  });

  function createServer() {
    const server = http.createServer(async (req, res) => {
      const url = new URL(req.url || '/', 'http://localhost');
      const pathname = url.pathname;
      const method = String(req.method || 'GET').toUpperCase();

      // Public non-authenticated assets & discovery endpoints
      if (pathname === '/api/health') {
        return sendJson(res, 200, {
          ok: true,
          service: slug,
          title,
          framework: '@agentmine/framework@1.0.0',
          collections: collectionSpecs.map((c) => c.name),
          packages: [
            '@agentmine/server-kit',
            '@agentmine/auth-sdk',
            '@agentmine/secrets-local',
            '@agentmine/crud-store',
            '@agentmine/data-grid',
            '@agentmine/ui-shell',
            '@agentmine/autonomy-core',
            '@agentmine/ai-router',
            '@agentmine/site-intelligence',
            '@agentmine/mcp-kit',
            '@agentmine/ui-charts',
          ],
        });
      }

      if (pathname === '/llms.txt') {
        const body = buildLlmsTxt({ title, description, endpoints });
        res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-cache' });
        return res.end(body);
      }

      if (pathname === '/SKILL.md') {
        const body = buildSkillMarkdown({ slug, title, description, endpoints });
        res.writeHead(200, { 'Content-Type': 'text/markdown; charset=utf-8', 'Cache-Control': 'no-cache' });
        return res.end(body);
      }

      if (pathname === '/favicon.svg' || pathname === '/favicon.ico') {
        res.writeHead(200, { 'Content-Type': 'image/svg+xml', 'Cache-Control': 'public, max-age=3600' });
        return res.end(faviconSvg);
      }

      if (pathname === '/app-boot.js') {
        res.writeHead(200, { 'Content-Type': 'application/javascript; charset=utf-8', 'Cache-Control': 'no-cache' });
        return res.end(bootJs);
      }

      if (pathname.startsWith('/kit/')) {
        if (serveKitAsset(pathname, res, kitPackagesDir)) return;
        res.writeHead(404);
        return res.end('Not found');
      }

      if (pathname === '/' || pathname === '/index.html') {
        let html = renderVersionedHtmlString(rawHtml, {
          cookieHeader: req.headers.cookie || '',
          assetFileMap: {
            '/kit/ui-shell/tokens.css': path.join(kitPackagesDir, 'ui-shell/src/tokens.css'),
            '/kit/data-grid/data-grid.css': path.join(kitPackagesDir, 'data-grid/src/data-grid.css'),
            '/kit/framework/styles.css': path.join(kitPackagesDir, 'framework/src/styles.css'),
          },
        });
        html = html
          .replaceAll('"/favicon.svg"', `"/favicon.svg?v=${faviconHash}"`)
          .replaceAll('"/app-boot.js"', `"/app-boot.js?v=${bootJsHash}"`);
        const buf = Buffer.from(html, 'utf8');
        res.writeHead(200, {
          'Content-Type': 'text/html; charset=utf-8',
          'Content-Length': buf.length,
          'Cache-Control': 'no-store, no-cache, must-revalidate',
        });
        return res.end(buf);
      }

      // Non-throwing session status probe so signed-out public visits never log HTTP 401 console errors
      if (pathname === '/api/session' && method === 'GET') {
        const principalProbe = await authResolver.resolvePrincipal(req);
        if (!principalProbe.ok) {
          return sendJson(res, 200, {
            ok: true,
            authenticated: false,
            loginUrl: principalProbe.loginUrl || 'https://auth.agentmine.org/login',
            error: principalProbe.error || `Sign in with your AgentMine Account to access ${title}.`,
          });
        }
        return sendJson(res, 200, {
          ok: true,
          authenticated: true,
          principal: { actor: principalProbe.actor, role: principalProbe.role, mode: principalProbe.mode },
        });
      }

      // Resolve authenticated principal for all API routes
      const principal = await authResolver.resolvePrincipal(req);
      if (!principal.ok) {
        return sendJson(res, principal.status || 401, principal);
      }
      const ownerId = principal.ownerId || DEFAULT_OWNER_ID;

      // Ensure QA account also gets a clean seed copy in its isolated partition
      if (ownerId === QA_OWNER_ID) {
        for (const { spec: colSpec, store } of collections.values()) {
          if (colSpec.seedItems?.length) store.seedIfEmpty(colSpec.seedItems, QA_OWNER_ID);
        }
      }

      const checkPermission = (cap) => authorizeAction({ principal, capability: cap });

      // Custom escape-hatch routes if provided by host app
      if (typeof spec.customRoutes === 'function') {
        const handled = await spec.customRoutes({ req, res, url, method, principal, ownerId, sendJson, readJson, collections, aiRouter, auditLedger, siteRegistry, tracker });
        if (handled) return;
      }

      if (pathname === '/api/bootstrap' && method === 'GET') {
        await aiRouter.execute({ taskName: 'app:bootstrap', l1Fn: () => ({ handled: true, result: true }) });
        const initialData = {};
        const canUndo = {};
        for (const [name, { store }] of collections.entries()) {
          const listed = store.list({ ownerId, page: 1, pageSize: 200 });
          initialData[name] = listed.filteredRows;
          canUndo[name] = listed.canUndo;
        }
        return sendJson(res, 200, {
          ok: true,
          app: { slug, title, description },
          principal: { actor: principal.actor, role: principal.role, mode: principal.mode, isQaAccount: Boolean(principal.isQaAccount) },
          autonomyMode: autonomyMode.mode,
          collections: collectionSpecs.map((c) => ({
            name: c.name,
            label: c.label,
            singularLabel: c.singularLabel,
            addLabel: c.addLabel,
            pageSize: c.pageSize || 6,
            pageSizes: c.pageSizes || [6, 12, 25, 50],
            defaultGroupBy: c.defaultGroupBy || '',
            defaultSorts: c.defaultSorts || [],
            quickFilters: c.quickFilters || [],
            searchPlaceholder: c.searchPlaceholder,
            columns: c.columns || [],
            aiAutofillDefaults: c.aiAutofillDefaults || null,
          })),
          initialData,
          canUndo,
          apiKeys: keyStore.getMaskedStatus({ ownerId }),
          siteIntelligence: spec.siteIntelligence?.enabled !== false
            ? { adapters: siteRegistry.list(), series: tracker.listEntities() }
            : null,
        });
      }

      // CRUD Collections
      if (pathname.startsWith('/api/collections/')) {
        for (const [name, handler] of crudHandlers.entries()) {
          if (pathname === `/api/collections/${name}` || pathname.startsWith(`/api/collections/${name}/`)) {
            await aiRouter.execute({ taskName: `crud:${name}:${method}`, l1Fn: () => ({ handled: true, result: true }) });
            const handled = await handler(req, res, url, { ownerId, checkPermission });
            if (handled) return;
          }
        }
      }

      // Encrypted BYOK API Keys (NEVER returns raw keys)
      if (pathname === '/api/keys' && method === 'GET') {
        return sendJson(res, 200, { ok: true, keys: keyStore.getMaskedStatus({ ownerId }) });
      }
      if (pathname === '/api/keys' && method === 'POST') {
        const perm = checkPermission(CAPABILITIES.MANAGE_KEYS);
        if (!perm.allowed) return sendJson(res, 403, { ok: false, error: perm.reason });
        try {
          const body = await readJson(req);
          const saved = keyStore.setKey({ ownerId, providerId: body.providerId, apiKey: body.apiKey });
          return sendJson(res, 200, { ok: true, key: saved, keys: keyStore.getMaskedStatus({ ownerId }) });
        } catch (err) {
          return sendJson(res, 400, { ok: false, error: err.message });
        }
      }

      // Telemetry & Causal Audit Ledger
      if (pathname === '/api/telemetry' && method === 'GET') {
        return sendJson(res, 200, {
          ok: true,
          autonomyMode: autonomyMode.mode,
          router: aiRouter.getMetrics(),
          models: modelRegistry.rankByValue({ layer: 'L3' }),
        });
      }
      if (pathname === '/api/audit' && method === 'GET') {
        const page = Math.max(0, Number(url.searchParams.get('page') || 0));
        const pageSize = Math.max(1, Math.min(100, Number(url.searchParams.get('pageSize') || 50)));
        const query = url.searchParams.get('q') || '';
        return sendJson(res, 200, { ok: true, ...auditLedger.list({ page, pageSize, query }) });
      }

      // Site Intelligence & Time-Series API
      if (pathname === '/api/intelligence/overview' && method === 'GET') {
        return sendJson(res, 200, { ok: true, adapters: siteRegistry.list(), series: tracker.listEntities() });
      }
      if (pathname === '/api/intelligence/adapters' && method === 'POST') {
        const perm = checkPermission(CAPABILITIES.WRITE);
        if (!perm.allowed) return sendJson(res, 403, { ok: false, error: perm.reason });
        try {
          const body = await readJson(req);
          const adapter = siteRegistry.register(body);
          auditLedger.record({ title: `Added site adapter: ${adapter.name}`, causalLink: `Domains: ${adapter.domains.join(', ')}`, layer: 'L1' });
          return sendJson(res, 201, { ok: true, adapter });
        } catch (err) {
          return sendJson(res, 400, { ok: false, error: err.message });
        }
      }
      if (pathname.startsWith('/api/intelligence/adapters/') && method === 'DELETE') {
        const perm = checkPermission(CAPABILITIES.DELETE);
        if (!perm.allowed) return sendJson(res, 403, { ok: false, error: perm.reason });
        const id = decodeURIComponent(pathname.slice('/api/intelligence/adapters/'.length));
        const removed = siteRegistry.remove(id);
        return sendJson(res, removed ? 200 : 404, { ok: removed, id });
      }
      if (pathname === '/api/intelligence/extract' && method === 'POST') {
        const body = await readJson(req);
        const snapshot = body.snapshot || { nodes: [{ role: 'article', name: String(body.text || '') }] };
        const result = await aiRouter.execute({
          taskName: 'site_intelligence:extract',
          l1Fn: () => ({ handled: true, result: extractSiteIntelligence(snapshot, { url: body.url || '', title: body.title || '', registry: siteRegistry }) }),
        });
        return sendJson(res, 200, { ok: true, layer: result.layer, ...result.result });
      }
      if (pathname === '/api/intelligence/series' && method === 'POST') {
        const perm = checkPermission(CAPABILITIES.WRITE);
        if (!perm.allowed) return sendJson(res, 403, { ok: false, error: perm.reason });
        try {
          const body = await readJson(req);
          const rec = tracker.recordSnapshot(body);
          auditLedger.record({ title: `Recorded snapshot: ${rec.entity.label}`, causalLink: `Score ${rec.snapshot.velocity.velocityScore}/100 (${rec.snapshot.velocity.breakout})`, layer: 'L1' });
          return sendJson(res, 201, { ok: true, ...rec });
        } catch (err) {
          return sendJson(res, 400, { ok: false, error: err.message });
        }
      }

      // Streamable HTTP MCP endpoint (auto-exposes every collection + Site Intel + Telemetry)
      if (pathname === '/mcp' && method === 'POST') {
        try {
          const msg = await readJson(req);
          const reply = await mcpToolkit.handleJsonRpc(msg, { ownerId, principal, checkPermission });
          if (reply === null) {
            res.writeHead(204);
            return res.end();
          }
          return sendJson(res, 200, reply);
        } catch (err) {
          return sendJson(res, err?.statusCode || 400, {
            jsonrpc: '2.0',
            id: null,
            error: { code: -32700, message: err?.message || 'Invalid MCP request' },
          });
        }
      }

      // Realtime SSE stream
      if (pathname === '/api/events' && method === 'GET') {
        sseBus.subscribe(ownerId, req, res);
        return;
      }

      sendJson(res, 404, { ok: false, error: 'Route not found.' });
    });

    return {
      server,
      close: async () => {
        sseBus.closeAll();
        for (const { store } of collections.values()) store.close();
        await new Promise((resolve) => server.close(resolve));
      },
    };
  }

  return {
    slug,
    title,
    port,
    collections,
    authResolver,
    keyStore,
    aiRouter,
    auditLedger,
    siteRegistry,
    tracker,
    sseBus,
    createServer,
    async start(listenPort = port, host = '127.0.0.1') {
      const instance = createServer();
      await new Promise((resolve) => instance.server.listen(listenPort, host, resolve));
      const actualPort = instance.server.address().port;
      return { ...instance, port: actualPort, url: `http://${host}:${actualPort}` };
    },
  };
}
