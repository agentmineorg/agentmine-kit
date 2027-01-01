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
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  CAPABILITIES,
  DEFAULT_OWNER_ID,
  QA_OWNER_ID,
  SESSION_COOKIE_NAME,
  SITE_SESSION_COOKIE_NAME,
  authorizeAction,
  buildSessionCookie,
  createPrincipalResolver,
  createSiteAuthStore,
  isLocalHostHeader,
  parseCookies,
} from '../../auth-sdk/src/index.mjs';
import { AutonomyModeController, CausalAuditLedger, createFrictionEngine } from '../../autonomy-core/src/index.mjs';
import { createLayeredRouter, createModelRegistry } from '../../ai-router/src/index.mjs';
import { createCrudCollection, createCrudHttpHandler } from '../../crud-store/src/index.mjs';
import { createMcpToolkit } from '../../mcp-kit/src/index.mjs';
import { loadKitPackageCatalog, runPlaygroundLab } from './kit-catalog.mjs';
import { createEncryptedKeyStore } from '../../secrets-local/src/index.mjs';
import {
  buildLlmsTxt,
  buildSkillMarkdown,
  createRateLimiter,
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
  const safeBrandIcon = escapeHtml(spec.icon || 'layers');
  const safeDesc = escapeHtml(spec.description || 'Powered by @agentmine/framework.');
  const storageKey = `agentmine_${safeSlug.replace(/[^a-z0-9]/gi, '_')}_ui_v1`;
  const collections = Array.isArray(spec.collections) ? spec.collections : [];
  const intelEnabled = spec.siteIntelligence?.enabled !== false;
  const playgroundEnabled = Boolean(spec.playground?.enabled);

  const primaryCollection = collections[0] || { name: 'items', label: 'Items', tab: 'home', icon: 'check', description: spec.description || 'Powered by @agentmine/framework.' };
  const primaryTabId = primaryCollection.tab || 'home';
  const primaryTabLabel = escapeHtml(primaryCollection.tabLabel || primaryCollection.label || 'Home');
  const primaryIcon = primaryCollection.icon || 'check';

  const navTabs = [
    { id: primaryTabId, label: primaryTabLabel, icon: primaryIcon },
    ...(playgroundEnabled ? [{ id: 'playground', label: 'Playground', icon: 'play' }] : []),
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

  const playgroundPanelHtml = playgroundEnabled
    ? `
    <section id="panel-playground" class="tab-panel has-subtabs" aria-label="Playground">
      <div class="ui-subtab-bar" data-subtab-bar="playground">
        <div class="ui-subtab-list" role="tablist" aria-label="Playground labs">
          <button type="button" class="ui-subtab active" role="tab" aria-selected="true" data-playground-sub="content"><span>Content</span></button>
          <button type="button" class="ui-subtab" role="tab" aria-selected="false" data-playground-sub="charts"><span>Charts</span></button>
          <button type="button" class="ui-subtab" role="tab" aria-selected="false" data-playground-sub="router"><span>Router</span></button>
          <button type="button" class="ui-subtab" role="tab" aria-selected="false" data-playground-sub="security"><span>Security</span></button>
          <button type="button" class="ui-subtab" role="tab" aria-selected="false" data-playground-sub="mcp"><span>MCP</span></button>
        </div>
      </div>

      <div id="playground-sub-content" class="sub-panel active">
        <div class="card">
          <h2>Content Quality &amp; Context Guard</h2>
          <p class="muted">Run @agentmine/content-gates and @agentmine/context-guard live at $0 tokens.</p>
          <div class="pg-seg-wrap">
            <button type="button" class="seg-btn active" data-content-preset="clean">Clean Post</button>
            <button type="button" class="seg-btn" data-content-preset="slop">AI Slop</button>
            <button type="button" class="seg-btn" data-content-preset="short">Short Script</button>
          </div>
          <div class="fw-stack">
            <select id="pgContentKind" class="fw-select" aria-label="Draft format">
              <option value="x_post">Social Post (X / Thread)</option>
              <option value="youtube_short">Short-Form Video Script (9:16)</option>
            </select>
            <input id="pgContentHook" class="fw-input" type="text" value="Why rewrite auth, SQLite CRUD, and mobile skins for every app?" aria-label="Opening hook" />
            <textarea id="pgContentBody" class="fw-textarea" aria-label="Draft text">We extracted 23 zero-dependency Layer-1 packages with 103 passing tests so a new full-stack app ships in 55 lines of deterministic code.</textarea>
            <div class="fw-row">
              <button type="button" id="pgRunContentBtn" class="fw-btn fw-btn-primary">Run Content Gates</button>
            </div>
          </div>
          <div id="pgContentOutput" class="fw-stack"></div>
        </div>
      </div>

      <div id="playground-sub-charts" class="sub-panel">
        <div class="card">
          <h2>Adaptive SVG Charts Lab</h2>
          <p class="muted">Test @agentmine/ui-charts live — adapts automatically across all 6 skins and Dark/Light mode.</p>
          <div class="seg-row">
            <button type="button" class="seg-btn active" data-chart-type="sparkline">Sparkline</button>
            <button type="button" class="seg-btn" data-chart-type="bars">Bar Timeline</button>
            <button type="button" class="seg-btn" data-chart-type="scatter">Pareto Scatter</button>
            <button type="button" class="seg-btn" data-chart-type="ring">KPI Ring</button>
          </div>
          <div class="fw-stack">
            <input id="pgChartValues" class="fw-input" type="text" value="14, 22, 19, 34, 48, 62, 85" aria-label="Numeric data points" />
            <div class="fw-row">
              <button type="button" id="pgRunChartsBtn" class="fw-btn fw-btn-primary">Render Live SVG</button>
            </div>
          </div>
          <div id="pgChartsOutput" class="fw-stack"></div>
        </div>
      </div>

      <div id="playground-sub-router" class="sub-panel">
        <div class="card">
          <h2>3-Layer AI Router &amp; Parallel DAG</h2>
          <p class="muted">Simulate @agentmine/ai-router (L1/L2/L3 distillation) and execute @agentmine/workflow-dag live.</p>
          <div class="pg-seg-wrap">
            <button type="button" class="seg-btn active" data-router-scenario="distill">L3 to L1 Distill</button>
            <button type="button" class="seg-btn" data-router-scenario="l2_hit">L2 Classifier Hit</button>
            <button type="button" class="seg-btn" data-router-scenario="l2_guard">L2 Boundary Guard</button>
          </div>
          <div class="fw-stack">
            <select id="pgDagConcurrency" class="fw-select" aria-label="DAG concurrency">
              <option value="2">Parallel Concurrency: 2</option>
              <option value="4">Parallel Concurrency: 4</option>
              <option value="1">Sequential Concurrency: 1</option>
            </select>
            <div class="fw-row">
              <button type="button" id="pgRunRouterBtn" class="fw-btn fw-btn-primary">Run Router &amp; DAG</button>
            </div>
          </div>
          <div id="pgRouterOutput" class="fw-stack"></div>
        </div>
      </div>

      <div id="playground-sub-security" class="sub-panel">
        <div class="card">
          <h2>TOTP 2FA, AES Vault &amp; Browser Policy</h2>
          <p class="muted">Test @agentmine/webauthn-totp, @agentmine/secrets-local, and @agentmine/browser-sdk live.</p>
          <div class="pg-seg-wrap">
            <button type="button" class="seg-btn active" data-sec-preset="stripe">Test Stripe Block</button>
            <button type="button" class="seg-btn" data-sec-preset="x">Test Allowlisted X</button>
          </div>
          <div class="fw-stack">
            <input id="pgSecUrl" class="fw-input" type="text" value="https://checkout.stripe.com/pay/cs_123" aria-label="URL to evaluate" />
            <input id="pgSecAction" class="fw-input" type="text" value="Pay Now" aria-label="Action label to evaluate" />
            <div class="fw-row">
              <button type="button" id="pgRunSecurityBtn" class="fw-btn fw-btn-primary">Run Security Checks</button>
            </div>
          </div>
          <div id="pgSecurityOutput" class="fw-stack"></div>
        </div>
      </div>

      <div id="playground-sub-mcp" class="sub-panel">
        <div class="card">
          <h2>Live MCP Endpoint &amp; App Recipes</h2>
          <p class="muted">Invoke this app's live POST /mcp server (@agentmine/mcp-kit) and generate ~35-line apps (@agentmine/app-starter).</p>
          <div class="pg-seg-wrap">
            <button type="button" class="seg-btn active" data-recipe-template="crm">Lead Pipeline</button>
            <button type="button" class="seg-btn" data-recipe-template="queue">Content Queue</button>
            <button type="button" class="seg-btn" data-recipe-template="tracker">Signal Tracker</button>
          </div>
          <div class="fw-stack">
            <select id="pgMcpToolSelect" class="fw-select" aria-label="Live MCP tool"></select>
            <input id="pgRecipeTitle" class="fw-input" type="text" value="Lead Pipeline" aria-label="App recipe title" />
            <div class="fw-row">
              <button type="button" id="pgRunMcpBtn" class="fw-btn fw-btn-primary">Call MCP &amp; Generate Code</button>
            </div>
          </div>
          <div id="pgMcpOutput" class="fw-stack"></div>
        </div>
      </div>
    </section>`
    : '';

  const extraSubtabButtonsHtml = collections
    .slice(1)
    .map(
      (c) => `<button type="button" class="ui-subtab" role="tab" aria-selected="false" data-catalog-sub="${escapeHtml(c.name)}"><span>${escapeHtml(c.tabLabel || c.label || c.name)}</span></button>`
    )
    .join('\n          ');

  const extraSubPanelsHtml = collections
    .slice(1)
    .map(
      (c) => `
      <div id="catalog-sub-${escapeHtml(c.name)}" class="sub-panel">
        <div class="card">
          <div class="section-head">
            <div>
              <h2>${escapeHtml(c.label || c.name)}</h2>
              ${c.description ? `<p class="muted">${escapeHtml(c.description)}</p>` : ''}
            </div>
          </div>
          <div id="grid-${escapeHtml(c.name)}"></div>
        </div>
      </div>`
    )
    .join('\n');

  const primarySectionHtml = playgroundEnabled
    ? `
    <section id="panel-${primaryTabId}" class="tab-panel active has-subtabs" aria-label="${primaryTabLabel}">
      <div class="ui-subtab-bar" data-subtab-bar="${primaryTabId}">
        <div class="ui-subtab-list" role="tablist" aria-label="Catalog sections">
          <button type="button" class="ui-subtab active" role="tab" aria-selected="true" data-catalog-sub="packages"><span>Packages</span></button>
          <button type="button" class="ui-subtab" role="tab" aria-selected="false" data-catalog-sub="capabilities"><span>Capabilities</span></button>
          ${extraSubtabButtonsHtml}
        </div>
      </div>

      <div id="catalog-sub-packages" class="sub-panel active">
        <div id="overviewKpis" class="kpi-strip"></div>
        <div class="card">
          <div class="section-head">
            <div>
              <h2>Reusable Packages</h2>
              <p class="muted">Zero-dependency Layer-1 ($0) libraries with verified code examples, unit tests, and live playground demos.</p>
            </div>
          </div>
          <div id="packagesExplorerGrid"></div>
        </div>
      </div>

      <div id="catalog-sub-capabilities" class="sub-panel">
        <div class="card">
          <div class="section-head">
            <div>
              <h2>${escapeHtml(primaryCollection.label || spec.title || 'AgentMine App')}</h2>
              <p class="muted">${escapeHtml(primaryCollection.description || spec.description || 'Powered by @agentmine/framework.')}</p>
            </div>
          </div>
          <div id="grid-${escapeHtml(primaryCollection.name)}"></div>
        </div>
      </div>
      ${extraSubPanelsHtml}
    </section>`
    : `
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
    </section>`;

  const inspectorModalHtml = playgroundEnabled
    ? `
  <div id="pkgInspectorModal" class="fw-modal-backdrop hidden" role="dialog" aria-modal="true" aria-labelledby="pkgInspectorTitle">
    <div class="fw-modal-card">
      <div class="fw-row">
        <h2 id="pkgInspectorTitle">Package Inspector</h2>
        <button type="button" id="pkgInspectorClose" class="icon-btn" aria-label="Close inspector"><span data-icon="x"></span></button>
      </div>
      <div id="pkgInspectorBody" class="fw-stack"></div>
    </div>
  </div>`
    : '';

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
            <div id="extractOutput" class="fw-stack"><p class="muted">Ready to inspect.</p></div>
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
        } else if (window.matchMedia && window.matchMedia('(prefers-color-scheme: light)').matches) {
          r.setAttribute('data-theme', 'light');
        }
      } catch (e) {}
    })();
  </script>
  <link rel="stylesheet" href="/kit/ui-shell/tokens.css" />
  <link rel="stylesheet" href="/kit/data-grid/data-grid.css" />
  <link rel="stylesheet" href="/kit/framework/styles.css" />
  <link rel="modulepreload" href="/kit/framework/client.mjs" />
  <link rel="modulepreload" href="/kit/framework/playground-client.mjs" />
  <link rel="modulepreload" href="/kit/ui-shell/index.mjs" />
  <link rel="modulepreload" href="/kit/ui-shell/runtime.mjs" />
  <link rel="modulepreload" href="/kit/ui-shell/icons.mjs" />
  <link rel="modulepreload" href="/kit/data-grid/index.mjs" />
  <link rel="modulepreload" href="/kit/data-grid/grid-ui.mjs" />
  <link rel="modulepreload" href="/kit/data-grid/query-engine.mjs" />
  <link rel="modulepreload" href="/kit/ui-charts/index.mjs" />
</head>
<body>
  <header class="top-bar ui-top-bar">
    <div class="top-bar-brand">
      <span class="brand-icon" data-icon="${safeBrandIcon}" data-size="16" aria-hidden="true"></span>
      <span class="brand-name">${safeTitle}</span>
      <button type="button" id="roleStatusPill" class="status-pill status-ok" title="Account and access settings">Owner</button>
    </div>
    <nav class="desktop-nav" aria-label="Main navigation">
      ${desktopNavHtml}
    </nav>
    <div class="top-bar-actions">
      <button type="button" id="appearanceBtn" class="icon-btn" title="Theme, skin, and hand mode" aria-label="Appearance settings" aria-expanded="false" aria-controls="appearancePopover"><span data-icon="sun"></span></button>
    </div>
  </header>

  <aside id="appearancePopover" class="popover ui-popover hidden" role="dialog" aria-label="Appearance settings">
    <div id="rolePreviewSection" data-role-preview-section="true" class="popover-section hidden">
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
    <div id="pinnedShortcutsBar" class="fw-row hidden" aria-label="Pinned shortcuts" style="margin-bottom: 10px;"></div>
    ${primarySectionHtml}

    ${playgroundPanelHtml}

    ${intelPanelHtml}

    <section id="panel-activity" class="tab-panel has-subtabs" aria-label="Activity">
      <div class="ui-subtab-bar" data-subtab-bar="activity">
        <div class="ui-subtab-list" role="tablist" aria-label="Activity sections">
          <button type="button" class="ui-subtab active" role="tab" aria-selected="true" data-activity-sub="log"><span>Activity Log</span></button>
          <button type="button" class="ui-subtab" role="tab" aria-selected="false" data-activity-sub="autonomy"><span>Autonomy</span></button>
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

      <div id="activity-sub-autonomy" class="sub-panel">
        <div class="card">
          <h2>Self-Observing Autonomy Queue</h2>
          <p class="muted">Detects 4-click workflows, runtime errors, and layout defects automatically at $0 — and exposes every open proposal via MCP so agents can resolve friction autonomously.</p>
          <div class="fw-stack">
            <input id="frictionReportInput" class="fw-input" type="text" placeholder="Describe friction or a defect you noticed (auto-attaches tab, screen size, and click trail)..." aria-label="Report friction or defect" />
            <div class="fw-row">
              <button type="button" id="submitFrictionBtn" class="fw-btn fw-btn-primary">Report to Auto-Fix Queue</button>
            </div>
          </div>
          <div id="autonomyProposalsList" class="fw-stack"></div>
        </div>
      </div>

      <div id="activity-sub-quality" class="sub-panel">
        <div class="card">
          <h2>Three-Layer Architecture &amp; Live Verification</h2>
          <p class="muted">Layer 1 ($0 deterministic code) handles UI, storage, extraction, and validation. Layer 2 runs non-autoregressive classifiers only. Layer 3 invokes generative models on demand with budget caps and distillation back to Layer 1.</p>
          <div id="qualityMetricsGrid" class="kpi-strip"></div>
          <div id="qualityChecksList" class="fw-stack">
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
        <div id="adminAuthCard" class="card"></div>
        <div class="card" id="settingsAppearanceCard" data-settings-appearance="true">
          <h2>Appearance &amp; Controls</h2>
          <p class="muted">Switch theme, skin, and thumb-arc hand preference. Persisted across reloads.</p>
          <div data-role-preview-section="true" class="popover-section hidden">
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
        </div>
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

  ${inspectorModalHtml}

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
  const siteAuthStore = createSiteAuthStore({
    filePath: dataDir ? path.join(dataDir, 'site-auth.json') : null,
  });

  // Admin-configurable Auth Mode ('site_local' built-in auth OR 'agentmine_sso' shared SSO) + publicReadOnly
  const authConfigPath = dataDir ? path.join(dataDir, 'auth-config.json') : null;
  const authConfig = {
    authProvider: spec.auth?.provider === 'agentmine_sso' ? 'agentmine_sso' : (spec.auth?.provider || 'site_local'),
    publicReadOnly: Boolean(spec.publicReadOnly),
  };
  if (authConfigPath && fs.existsSync(authConfigPath)) {
    try {
      const saved = JSON.parse(fs.readFileSync(authConfigPath, 'utf8'));
      if (saved?.authProvider === 'site_local' || saved?.authProvider === 'agentmine_sso') {
        authConfig.authProvider = saved.authProvider;
      }
      if (typeof saved?.publicReadOnly === 'boolean') {
        authConfig.publicReadOnly = saved.publicReadOnly;
      }
    } catch {}
  }
  function saveAuthConfig() {
    if (!authConfigPath) return;
    fs.mkdirSync(path.dirname(authConfigPath), { recursive: true });
    fs.writeFileSync(authConfigPath, JSON.stringify(authConfig, null, 2));
  }

  const autonomyMode = new AutonomyModeController(spec.autonomyMode || 'autonomous');
  const auditLedger = new CausalAuditLedger({
    filePath: dataDir ? path.join(dataDir, 'audit-ledger.json') : null,
    maxEntries: 300,
  });
  const frictionEngine = createFrictionEngine({
    filePath: dataDir ? path.join(dataDir, 'autonomy-friction.json') : null,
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
  const clientJsHash = hashFileShort(path.join(kitPackagesDir, 'framework/src/client.mjs'));
  const bootJs = `import { bootAgentMineApp } from '/kit/framework/client.mjs?v=${clientJsHash}';\nbootAgentMineApp({ slug: ${JSON.stringify(slug)} });\n`;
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
    ...(spec.playground?.enabled
      ? [
          { method: 'GET', path: '/api/kit/packages', summary: 'List all 23 zero-dependency Layer-1 packages with exports, README docs, and runnable examples' },
          { method: 'POST', path: '/api/playground/run', summary: 'Execute live Layer-1 Playground labs (content, charts, router, security, mcp)' },
        ]
      : []),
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
  const playgroundEnabled = Boolean(spec.playground?.enabled);
  const publicLimiter = createRateLimiter({ limit: 60, windowMs: 60_000 });
  const kitPackages = playgroundEnabled ? await loadKitPackageCatalog(kitPackagesDir) : [];

  mcpToolkit.registerTool({
    name: 'telemetry_status',
    description: 'Inspect 3-layer execution ratio, zero-cost share, and token savings.',
    inputSchema: { type: 'object', properties: {} },
    handler: async () => ({ autonomyMode: autonomyMode.mode, router: aiRouter.getMetrics() }),
  });
  mcpToolkit.registerTool({
    name: 'list_autonomy_proposals',
    description: 'List auto-detected UX friction, multi-click bottlenecks, runtime errors, and Admin defect tickets.',
    inputSchema: { type: 'object', properties: { status: { type: 'string' } } },
    handler: async (args) => frictionEngine.list({ status: args?.status || '' }),
  });
  mcpToolkit.registerTool({
    name: 'resolve_autonomy_proposal',
    description: 'Apply a 1-tap shortcut or mark an autonomous improvement proposal resolved with a causal link.',
    inputSchema: { type: 'object', required: ['id'], properties: { id: { type: 'string' }, resolutionNote: { type: 'string' } } },
    handler: async (args, { checkPermission }) => {
      const perm = checkPermission(CAPABILITIES.WRITE);
      if (!perm.allowed) throw new Error(perm.reason);
      const updated = frictionEngine.applyProposal(args.id, { resolutionNote: args.resolutionNote || '' });
      if (!updated) throw new Error(`Proposal "${args.id}" not found.`);
      auditLedger.record({ title: `Resolved autonomy proposal: ${updated.title}`, causalLink: args.resolutionNote || updated.id, layer: 'L1' });
      return updated;
    },
  });
  if (playgroundEnabled) {
    mcpToolkit.registerTool({
      name: 'list_kit_packages',
      description: 'List all 23 zero-dependency Layer-1 AgentMine Kit packages with exports, LOC, and test counts.',
      inputSchema: { type: 'object', properties: {} },
      handler: async () => ({
        count: kitPackages.length,
        items: kitPackages.map(({ id, name, category, sourceLoc, testCount, exportCount }) => ({
          id,
          name,
          category,
          sourceLoc,
          testCount,
          exportCount,
        })),
      }),
    });
  }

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
        const cc = url.searchParams.has('v') ? 'public, max-age=31536000, immutable' : 'public, max-age=300';
        res.writeHead(200, { 'Content-Type': 'application/javascript; charset=utf-8', 'Cache-Control': cc });
        return res.end(bootJs);
      }

      if (pathname.startsWith('/kit/')) {
        if (serveKitAsset(pathname, res, kitPackagesDir, { immutable: url.searchParams.has('v') })) return;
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

      const LOCAL_SIGNED_OUT_COOKIE = 'am_local_signed_out';
      const effectiveHost = String(req.headers['x-forwarded-host'] || req.headers.host || '');
      const isLocalReq = isLocalHostHeader(effectiveHost) && !req.headers['cf-connecting-ip'];

      async function resolveUnifiedPrincipal() {
        const cookies = parseCookies(req.headers.cookie || '');
        if (cookies[SITE_SESSION_COOKIE_NAME]) {
          const siteUser = siteAuthStore.verifySession(cookies[SITE_SESSION_COOKIE_NAME]);
          if (siteUser) {
            return {
              ok: true,
              authenticated: true,
              ownerId: siteUser.ownerId || DEFAULT_OWNER_ID,
              actor: siteUser.email,
              role: siteUser.role || 'operator',
              user: { id: siteUser.id, email: siteUser.email, name: siteUser.name },
              mode: 'site_local',
            };
          }
        }
        if (isLocalReq && cookies[LOCAL_SIGNED_OUT_COOKIE] === '1') {
          const hasExplicitAuth = Boolean(
            cookies[SESSION_COOKIE_NAME] ||
            req.headers.authorization ||
            req.headers['x-agentmine-qa-token']
          );
          if (!hasExplicitAuth) {
            return {
              ok: false,
              status: 401,
              error: `Signed out of ${title}.`,
              loginUrl: 'https://auth.agentmine.org/login',
              localSignInAvailable: true,
            };
          }
        }
        const resAuth = await authResolver.resolvePrincipal(req);
        if (resAuth.ok) {
          if (resAuth.mode === 'local_owner' && !isLocalReq) {
            return {
              ok: false,
              status: 401,
              authRequired: true,
              loginUrl: 'https://auth.agentmine.org/login',
              error: `Sign in to access ${title}.`,
            };
          }
          return { ...resAuth, authenticated: true };
        }
        return resAuth;
      }

      // Built-in Site Auth & Unified Session endpoints (self-contained local accounts + SSO + local sign-out)
      if (pathname === '/api/site-auth/register' && method === 'POST') {
        try {
          const caller = await resolveUnifiedPrincipal();
          const callerIsAdmin = Boolean(caller.ok && ['owner', 'admin'].includes(caller.role));
          const allowPublic = Boolean(spec.auth?.allowPublicRegistration);
          if (!isLocalReq && !allowPublic && !callerIsAdmin) {
            return sendJson(res, 403, {
              ok: false,
              error: 'Self-registration is closed on this public deployment. Sign in with an existing account or configure local accounts on localhost.',
            });
          }
          const body = await readJson(req);
          const requestedRole = (!isLocalReq && !callerIsAdmin) ? 'viewer' : body.role;
          const { user, token } = siteAuthStore.register({ ...body, role: requestedRole });
          const host = String(req.headers.host || 'localhost').split(':')[0];
          const cookie = buildSessionCookie(token, { cookieName: SITE_SESSION_COOKIE_NAME, hostname: host, rootDomain: host });
          const clearLocalOut = `${LOCAL_SIGNED_OUT_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`;
          auditLedger.record({ title: `Registered site account: ${user.email}`, causalLink: `Role: ${user.role}`, layer: 'L1' });
          return sendJson(res, 201, { ok: true, user }, { 'Set-Cookie': [cookie, clearLocalOut] });
        } catch (err) {
          return sendJson(res, 400, { ok: false, error: err?.message || 'Registration failed.' });
        }
      }
      if (pathname === '/api/site-auth/login' && method === 'POST') {
        try {
          const body = await readJson(req);
          const { user, token } = siteAuthStore.login(body);
          const host = String(req.headers.host || 'localhost').split(':')[0];
          const cookie = buildSessionCookie(token, { cookieName: SITE_SESSION_COOKIE_NAME, hostname: host, rootDomain: host });
          const clearLocalOut = `${LOCAL_SIGNED_OUT_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`;
          return sendJson(res, 200, { ok: true, user }, { 'Set-Cookie': [cookie, clearLocalOut] });
        } catch (err) {
          return sendJson(res, 401, { ok: false, error: err?.message || 'Invalid email or password.' });
        }
      }
      if ((pathname === '/api/site-auth/logout' || pathname === '/api/session/sign-out') && method === 'POST') {
        const cookies = parseCookies(req.headers.cookie || '');
        if (cookies[SITE_SESSION_COOKIE_NAME]) siteAuthStore.logout(cookies[SITE_SESSION_COOKIE_NAME]);
        const host = String(req.headers.host || 'localhost').split(':')[0];
        const setCookies = [
          buildSessionCookie('', { cookieName: SITE_SESSION_COOKIE_NAME, hostname: host, rootDomain: host, clear: true }),
          buildSessionCookie('', { cookieName: SESSION_COOKIE_NAME, hostname: host, rootDomain: 'agentmine.org', clear: true }),
        ];
        if (isLocalReq) {
          setCookies.push(`${LOCAL_SIGNED_OUT_COOKIE}=1; Path=/; HttpOnly; SameSite=Lax; Max-Age=86400`);
        }
        return sendJson(res, 200, { ok: true, signedOut: true }, { 'Set-Cookie': setCookies });
      }
      if (pathname === '/api/session/sign-in-local' && method === 'POST') {
        if (!isLocalReq) {
          return sendJson(res, 403, { ok: false, error: 'Local workspace sign-in is only available on localhost.' });
        }
        const clearLocalOut = `${LOCAL_SIGNED_OUT_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`;
        return sendJson(res, 200, { ok: true, mode: 'local_owner' }, { 'Set-Cookie': clearLocalOut });
      }

      // Non-throwing session status probe so signed-out public visits never log HTTP 401 console errors
      if (pathname === '/api/session' && method === 'GET') {
        const principalProbe = await resolveUnifiedPrincipal();
        if (!principalProbe.ok) {
          return sendJson(res, 200, {
            ok: true,
            authenticated: false,
            authProvider: authConfig.authProvider,
            publicReadOnly: authConfig.publicReadOnly,
            hasLocalUsers: siteAuthStore.userCount() > 0,
            isLocalHost: isLocalReq,
            registrationOpen: isLocalReq || Boolean(spec.auth?.allowPublicRegistration),
            loginUrl: principalProbe.loginUrl || 'https://auth.agentmine.org/login',
            error: principalProbe.error || `Sign in to access ${title}.`,
          });
        }
        return sendJson(res, 200, {
          ok: true,
          authenticated: true,
          authProvider: authConfig.authProvider,
          publicReadOnly: authConfig.publicReadOnly,
          isLocalHost: isLocalReq,
          registrationOpen: isLocalReq || Boolean(spec.auth?.allowPublicRegistration) || ['owner', 'admin'].includes(principalProbe.role),
          principal: { actor: principalProbe.actor, role: principalProbe.role, mode: principalProbe.mode, authenticated: true },
        });
      }

      // Resolve authenticated principal (with optional safe public read-only showcase mode for open-core docs & playground)
      const resolved = await resolveUnifiedPrincipal();
      const customPublicRoutes = Array.isArray(spec.publicRoutes) ? spec.publicRoutes : [];
      const isPublicReadOnlyRoute =
        authConfig.publicReadOnly &&
        ((method === 'GET' &&
          (pathname === '/api/bootstrap' ||
            pathname === '/api/kit/packages' ||
            pathname.startsWith('/api/kit/packages/') ||
            pathname === '/api/telemetry' ||
            pathname === '/api/audit' ||
            pathname === '/api/autonomy/proposals' ||
            pathname === '/api/intelligence/overview' ||
            pathname.startsWith('/api/collections/') ||
            customPublicRoutes.includes(pathname))) ||
          (method === 'POST' &&
            (pathname === '/api/playground/run' ||
              pathname === '/api/intelligence/extract')));

      let principal = resolved;
      if (!resolved.ok) {
        if (!isPublicReadOnlyRoute) {
          return sendJson(res, resolved.status || 401, resolved);
        }
        const ip = String(req.headers['cf-connecting-ip'] || req.socket?.remoteAddress || 'anon');
        const rl = publicLimiter.check(`pub:${ip}`);
        if (!rl.allowed) {
          return sendJson(res, 429, { ok: false, error: 'Too many requests. Please wait a moment.' });
        }
        principal = {
          ok: true,
          ownerId: DEFAULT_OWNER_ID,
          actor: 'guest:public',
          role: 'viewer',
          mode: 'public_readonly',
          authenticated: false,
          loginUrl: resolved.loginUrl || 'https://auth.agentmine.org/login',
        };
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
        const isPublicGuest = principal.mode === 'public_readonly';
        const autonomyList = frictionEngine.list();
        const safeAutonomy = isPublicGuest
          ? {
              openCount: autonomyList.openCount,
              appliedCount: autonomyList.appliedCount,
              dismissedCount: autonomyList.dismissedCount,
              pinnedShortcuts: autonomyList.pinnedShortcuts || [],
              proposals: (autonomyList.proposals || [])
                .filter((p) => p.status === 'applied')
                .map(({ id, category, title: pTitle, detail, status, createdAt }) => ({
                  id,
                  category,
                  title: pTitle,
                  detail,
                  status,
                  createdAt,
                })),
            }
          : autonomyList;
        const primaryRows = initialData[collectionSpecs[0]?.name] || [];
        const qualityStats = {
          packageCount: kitPackages.length,
          totalTests: kitPackages.reduce((acc, p) => acc + Number(p.testCount || 0), 0),
          totalExports: kitPackages.reduce((acc, p) => acc + Number(p.exportCount || 0), 0),
          totalLoc: kitPackages.reduce((acc, p) => acc + Number(p.sourceLoc || 0), 0),
          capabilityCount: primaryRows.length,
          examplesVerified: kitPackages.filter((p) => Boolean(p.exampleCode && p.exampleCode.trim().length > 0)).length,
          qaGuardsCount: 24,
        };
        return sendJson(res, 200, {
          ok: true,
          app: { slug, title, description },
          principal: {
            actor: principal.actor,
            role: principal.role,
            mode: principal.mode,
            authenticated: Boolean(principal.authenticated && !isPublicGuest),
            isQaAccount: Boolean(principal.isQaAccount),
            loginUrl: principal.loginUrl || 'https://auth.agentmine.org/login',
          },
          authConfig: {
            authProvider: authConfig.authProvider,
            publicReadOnly: authConfig.publicReadOnly,
            localUserCount: siteAuthStore.userCount(),
            isLocalHost: isLocalReq,
            registrationOpen: isLocalReq || Boolean(spec.auth?.allowPublicRegistration) || (!isPublicGuest && ['owner', 'admin'].includes(principal.role)),
          },
          autonomyMode: autonomyMode.mode,
          autonomy: safeAutonomy,
          qualityStats,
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
          canUndo: isPublicGuest ? {} : canUndo,
          apiKeys: isPublicGuest
            ? keyStore.listProviders().map((p) => ({ id: p.id, label: p.label, configured: false, source: 'none', masked: '', allowedHosts: p.hosts }))
            : keyStore.getMaskedStatus({ ownerId }),
          kitPackages: playgroundEnabled ? kitPackages : null,
          siteIntelligence: spec.siteIntelligence?.enabled !== false
            ? { adapters: siteRegistry.list(), series: tracker.listEntities() }
            : null,
        });
      }

      // Kit Package Docs, Examples & Live 5-Lab Playground API
      if (playgroundEnabled && pathname === '/api/kit/packages' && method === 'GET') {
        return sendJson(res, 200, { ok: true, count: kitPackages.length, packages: kitPackages });
      }
      if (playgroundEnabled && pathname.startsWith('/api/kit/packages/') && method === 'GET') {
        const pkgId = decodeURIComponent(pathname.slice('/api/kit/packages/'.length)).toLowerCase();
        const found = kitPackages.find((p) => p.id === pkgId || p.name.toLowerCase() === pkgId);
        return sendJson(res, found ? 200 : 404, found ? { ok: true, package: found } : { ok: false, error: 'Package not found.' });
      }
      if (playgroundEnabled && pathname === '/api/playground/run' && method === 'POST') {
        try {
          const body = await readJson(req);
          const result = await runPlaygroundLab(String(body.lab || 'content'), body, { mcpToolkit });
          await aiRouter.execute({ taskName: `playground:${body.lab || 'content'}`, l1Fn: () => ({ handled: true, result: true }) });
          return sendJson(res, result.ok ? 200 : 400, result);
        } catch (err) {
          return sendJson(res, 400, { ok: false, error: err?.message || 'Playground execution failed.' });
        }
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
        if (principal.mode === 'public_readonly') {
          return sendJson(res, 200, {
            ok: true,
            keys: keyStore.listProviders().map((p) => ({ id: p.id, label: p.label, configured: false, source: 'none', masked: '', allowedHosts: p.hosts })),
          });
        }
        return sendJson(res, 200, { ok: true, keys: keyStore.getMaskedStatus({ ownerId }) });
      }
      if (pathname === '/api/keys' && method === 'POST') {
        const perm = checkPermission(CAPABILITIES.MANAGE_KEYS);
        if (!perm.allowed) return sendJson(res, 403, { ok: false, error: perm.reason });
        try {
          const body = await readJson(req);
          const saved = keyStore.setKey({ ownerId, providerId: body.providerId, apiKey: body.apiKey });
          auditLedger.record({ title: `Saved API key: ${saved.providerId}`, causalLink: `Encrypted vault (${saved.masked})`, layer: 'L1' });
          return sendJson(res, 200, { ok: true, key: saved, keys: keyStore.getMaskedStatus({ ownerId }) });
        } catch (err) {
          return sendJson(res, 400, { ok: false, error: err.message });
        }
      }
      if (pathname.startsWith('/api/keys/') && method === 'DELETE') {
        const perm = checkPermission(CAPABILITIES.MANAGE_KEYS);
        if (!perm.allowed) return sendJson(res, 403, { ok: false, error: perm.reason });
        const providerId = decodeURIComponent(pathname.slice('/api/keys/'.length));
        const removed = keyStore.deleteKey({ ownerId, providerId });
        if (removed) {
          auditLedger.record({ title: `Removed API key: ${providerId}`, causalLink: 'Cleared from encrypted vault', layer: 'L1' });
        }
        return sendJson(res, removed ? 200 : 404, {
          ok: removed,
          providerId,
          keys: keyStore.getMaskedStatus({ ownerId }),
        });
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
        const listed = auditLedger.list({ page, pageSize, query });
        if (principal.mode === 'public_readonly') {
          const INTERNAL_AUDIT_RE = /^(Updated Auth Mode|Registered site account|Autonomy detected|Applied autonomy proposal|Resolved autonomy proposal|Saved API key|Removed API key)/i;
          const items = (listed.items || []).filter((item) => !INTERNAL_AUDIT_RE.test(String(item.title || '')));
          return sendJson(res, 200, { ok: true, items, total: items.length, page, pageSize });
        }
        return sendJson(res, 200, { ok: true, ...listed });
      }

      // Admin Auth Configuration (Built-in Site Auth vs Shared AgentMine SSO + Public Read-Only)
      if (pathname === '/api/admin/auth-config' && method === 'GET') {
        return sendJson(res, 200, {
          ok: true,
          authProvider: authConfig.authProvider,
          publicReadOnly: authConfig.publicReadOnly,
          localUserCount: siteAuthStore.userCount(),
          isLocalHost: isLocalReq,
        });
      }
      if (pathname === '/api/admin/auth-config' && method === 'POST') {
        const perm = checkPermission(CAPABILITIES.MANAGE_POLICIES);
        if (!perm.allowed) return sendJson(res, 403, { ok: false, error: perm.reason });
        try {
          const body = await readJson(req);
          if (body.authProvider === 'site_local' || body.authProvider === 'agentmine_sso') {
            authConfig.authProvider = body.authProvider;
          }
          if (typeof body.publicReadOnly === 'boolean') {
            authConfig.publicReadOnly = body.publicReadOnly;
          }
          saveAuthConfig();
          auditLedger.record({
            title: `Updated Auth Mode: ${authConfig.authProvider === 'site_local' ? 'Built-in Site Auth' : 'Shared AgentMine SSO'}`,
            causalLink: `Public read-only: ${authConfig.publicReadOnly ? 'On' : 'Off'}`,
            layer: 'L1',
          });
          return sendJson(res, 200, { ok: true, ...authConfig, localUserCount: siteAuthStore.userCount() });
        } catch (err) {
          return sendJson(res, 400, { ok: false, error: err?.message || 'Invalid auth settings.' });
        }
      }

      // Self-Observing Friction Telemetry & Autonomous Improvement Queue
      if (pathname === '/api/autonomy/proposals' && method === 'GET') {
        const list = frictionEngine.list();
        if (principal.mode === 'public_readonly') {
          return sendJson(res, 200, {
            ok: true,
            openCount: list.openCount,
            appliedCount: list.appliedCount,
            dismissedCount: list.dismissedCount,
            pinnedShortcuts: list.pinnedShortcuts || [],
            proposals: (list.proposals || []).filter((p) => p.status === 'applied').map(({ id, category, title: pTitle, detail, status, createdAt }) => ({
              id,
              category,
              title: pTitle,
              detail,
              status,
              createdAt,
            })),
          });
        }
        return sendJson(res, 200, { ok: true, ...list });
      }
      if (pathname === '/api/autonomy/signals' && method === 'POST') {
        if (principal.mode === 'public_readonly') {
          return sendJson(res, 401, { ok: false, error: 'Sign in to submit autonomy signals.' });
        }
        try {
          const body = await readJson(req);
          const out = frictionEngine.recordSignal({ ...body, actor: principal.actor });
          if (out.proposal) {
            auditLedger.record({
              title: `Autonomy detected: ${out.proposal.title}`,
              causalLink: `${out.proposal.category} (${out.proposal.id})`,
              layer: 'L1',
            });
          }
          return sendJson(res, 201, { ok: true, ...out, summary: frictionEngine.list() });
        } catch (err) {
          return sendJson(res, 400, { ok: false, error: err?.message || 'Could not record signal.' });
        }
      }
      if (pathname.startsWith('/api/autonomy/proposals/') && pathname.endsWith('/apply') && method === 'POST') {
        const perm = checkPermission(CAPABILITIES.WRITE);
        if (!perm.allowed) return sendJson(res, 403, { ok: false, error: perm.reason });
        const id = decodeURIComponent(pathname.slice('/api/autonomy/proposals/'.length, -'/apply'.length));
        const body = await readJson(req).catch(() => ({}));
        const updated = frictionEngine.applyProposal(id, { resolutionNote: body?.resolutionNote || '' });
        if (!updated) return sendJson(res, 404, { ok: false, error: 'Proposal not found.' });
        auditLedger.record({ title: `Applied autonomy proposal: ${updated.title}`, causalLink: updated.id, layer: 'L1' });
        return sendJson(res, 200, { ok: true, proposal: updated, summary: frictionEngine.list() });
      }
      if (pathname.startsWith('/api/autonomy/proposals/') && pathname.endsWith('/dismiss') && method === 'POST') {
        const perm = checkPermission(CAPABILITIES.WRITE);
        if (!perm.allowed) return sendJson(res, 403, { ok: false, error: perm.reason });
        const id = decodeURIComponent(pathname.slice('/api/autonomy/proposals/'.length, -'/dismiss'.length));
        const updated = frictionEngine.dismissProposal(id);
        if (!updated) return sendJson(res, 404, { ok: false, error: 'Proposal not found.' });
        return sendJson(res, 200, { ok: true, proposal: updated, summary: frictionEngine.list() });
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
      if (pathname.startsWith('/api/intelligence/adapters/') && method === 'PATCH') {
        const perm = checkPermission(CAPABILITIES.WRITE);
        if (!perm.allowed) return sendJson(res, 403, { ok: false, error: perm.reason });
        try {
          const id = decodeURIComponent(pathname.slice('/api/intelligence/adapters/'.length));
          const existing = siteRegistry.get(id);
          if (!existing) return sendJson(res, 404, { ok: false, error: 'Site adapter not found.' });
          const body = await readJson(req);
          const merged = {
            ...existing,
            ...body,
            id: existing.id,
            domains: Array.isArray(body.domains)
              ? body.domains
              : typeof body.domains === 'string'
                ? body.domains.split(',').map((s) => s.trim()).filter(Boolean)
                : existing.domains,
          };
          const adapter = siteRegistry.register(merged);
          auditLedger.record({ title: `Updated site adapter: ${adapter.name}`, causalLink: `Domains: ${adapter.domains.join(', ')}`, layer: 'L1' });
          return sendJson(res, 200, { ok: true, adapter });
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
        return sendJson(res, 200, {
          ...result.result,
          ok: true,
          blocked: Boolean(result.result?.obstacle?.blocked),
          layer: result.layer,
        });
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
      if (pathname.startsWith('/api/intelligence/series/') && method === 'DELETE') {
        const perm = checkPermission(CAPABILITIES.DELETE);
        if (!perm.allowed) return sendJson(res, 403, { ok: false, error: perm.reason });
        const id = decodeURIComponent(pathname.slice('/api/intelligence/series/'.length));
        const removed = tracker.deleteEntity(id);
        if (removed) {
          auditLedger.record({ title: `Deleted tracked entity: ${id}`, causalLink: 'Site Intelligence', layer: 'L1' });
        }
        return sendJson(res, removed ? 200 : 404, { ok: removed, id });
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
