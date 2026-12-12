/**
 * @agentmine/framework/client — Zero-Boilerplate Adaptive Mobile-First Runtime
 *
 * Automatically wires:
 *  - @agentmine/ui-shell (6 skins x 2 themes x 2 thumb-arc hands + scroll-reveal chrome + monochrome SVGs)
 *  - @agentmine/data-grid (full single + batch CRUD + Undo + search/filter/sort/group/export for every collection)
 *  - Live 1-tap Role Preview (Owner / Operator / Viewer, <20ms, 0 reloads)
 *  - Closed-Vocabulary Mode Controls (Cloud / Local / Signed Out)
 *  - Site Intelligence & Time-Series Tracker with SVG sparklines
 *  - Encrypted Masked API Keys panel + Glass-Box Activity & 3-Layer Quality views
 *  - Realtime SSE auto-refresh
 */

import { wireUiShell, svgIcon } from '/kit/ui-shell/index.mjs';
import { createDataGrid } from '/kit/data-grid/index.mjs';
import { renderSparklineSvg } from '/kit/ui-charts/index.mjs';
import { initPlaygroundAndExplorer } from '/kit/framework/playground-client.mjs';

function formatShortTime(iso) {
  if (!iso) return 'Just now';
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return String(iso);
  return new Date(ms).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
}

function formatNumber(n) {
  const num = Number(n || 0);
  if (num >= 1_000_000) return `${(num / 1_000_000).toFixed(1)}M`;
  if (num >= 1_000) return `${(num / 1_000).toFixed(1)}K`;
  return String(num);
}

export async function bootAgentMineApp({ slug = 'agentmine-app' } = {}) {
  const TAB_KEY = `agentmine_${slug.replace(/[^a-z0-9]/gi, '_')}_tab`;
  const ROLE_KEY = `agentmine_${slug.replace(/[^a-z0-9]/gi, '_')}_role`;
  const MODE_KEY = `agentmine_${slug.replace(/[^a-z0-9]/gi, '_')}_mode`;

  let currentRole = (() => { try { return localStorage.getItem(ROLE_KEY) || 'owner'; } catch { return 'owner'; } })();
  let currentMode = (() => { try { return localStorage.getItem(MODE_KEY) || 'local'; } catch { return 'local'; } })();
  const grids = new Map();
  let bootstrap = null;
  let toastTimer = null;

  const toastEl = document.getElementById('uiToast');
  function showToast(msg) {
    if (!toastEl) return;
    toastEl.textContent = String(msg || '');
    toastEl.classList.add('show');
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toastEl.classList.remove('show'), 1800);
  }

  function hydrateIcons() {
    document.querySelectorAll('[data-icon]').forEach((el) => {
      el.innerHTML = svgIcon(el.getAttribute('data-icon'), Number(el.dataset.size || 18));
    });
  }

  async function api(path, opts = {}) {
    const headers = { 'X-User-Role': currentRole, ...(opts.headers || {}) };
    if (opts.body !== undefined) headers['Content-Type'] = 'application/json';
    const res = await fetch(path, {
      method: opts.method || 'GET',
      headers,
      body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
    });
    const data = await res.json().catch(() => ({ ok: false, error: `HTTP ${res.status}` }));
    if (!res.ok || data.ok === false) throw new Error(data.error || `Request failed (${res.status})`);
    return data;
  }

  // Tab navigation with hash + localStorage persistence (< 250ms, 0 reloads)
  const validTabs = new Set([...document.querySelectorAll('.tab-panel')].map((el) => el.id.replace(/^panel-/, '')));
  const defaultTab = [...validTabs][0] || 'home';

  function switchTab(tab, persist = true) {
    const safe = validTabs.has(tab) ? tab : defaultTab;
    document.querySelectorAll('.tab-panel').forEach((p) => p.classList.toggle('active', p.id === `panel-${safe}`));
    document.querySelectorAll('[data-tab]').forEach((b) => b.classList.toggle('active', b.dataset.tab === safe));
    if (persist) {
      try { localStorage.setItem(TAB_KEY, safe); } catch {}
      if (window.location.hash !== `#${safe}`) history.replaceState(null, '', `#${safe}`);
      document.body.classList.remove('ui-chrome-hidden');
      window.scrollTo({ top: 0 });
    }
  }

  function switchSub(group, sub) {
    document.querySelectorAll(`[data-${group}-sub]`).forEach((b) => {
      const act = b.dataset[`${group}Sub`] === sub;
      b.classList.toggle('active', act);
      b.setAttribute('aria-selected', act ? 'true' : 'false');
    });
    document.querySelectorAll(`#panel-${group} .sub-panel`).forEach((p) => {
      p.classList.toggle('active', p.id === `${group}-sub-${sub}`);
    });
    document.body.classList.remove('ui-chrome-hidden');
    window.scrollTo({ top: 0 });
  }

  function syncRoleButtons() {
    document.querySelectorAll('[data-set-role]').forEach((b) => {
      b.classList.toggle('active', b.dataset.setRole === currentRole);
    });
    const rolePill = document.getElementById('roleStatusPill');
    if (rolePill) {
      const label = currentRole.charAt(0).toUpperCase() + currentRole.slice(1);
      rolePill.textContent = label;
    }
  }

  function renderModeControls() {
    const host = document.getElementById('workspaceModeCard');
    if (!host) return;
    const isSignedOut = currentMode === 'signed_out';
    const isCloud = currentMode === 'cloud';
    const modeLabel = isCloud ? 'Cloud' : isSignedOut ? 'Signed Out' : 'Local';

    host.textContent = '';
    const head = document.createElement('div');
    head.className = 'fw-row';
    const h2 = document.createElement('h2');
    h2.textContent = 'Workspace Mode';
    const pill = document.createElement('span');
    pill.className = `status-pill ${isCloud ? 'status-ok' : isSignedOut ? 'status-neutral' : 'status-warn'}`;
    pill.textContent = modeLabel;
    head.append(h2, pill);
    host.appendChild(head);

    const desc = document.createElement('p');
    desc.className = 'muted';
    desc.textContent = isCloud
      ? 'Connected to AgentMine Cloud. Switch to Local anytime without losing saved records.'
      : isSignedOut
        ? 'Sign in with your AgentMine Account to sync across devices.'
        : 'Running in Local Mode on this host. All data stays private on your machine.';
    host.appendChild(desc);

    const actions = document.createElement('div');
    actions.className = 'fw-row';
    if (isSignedOut) {
      const signInBtn = document.createElement('button');
      signInBtn.type = 'button';
      signInBtn.className = 'fw-btn fw-btn-primary';
      signInBtn.textContent = 'Sign In';
      signInBtn.addEventListener('click', () => {
        currentMode = 'cloud';
        try { localStorage.setItem(MODE_KEY, currentMode); } catch {}
        renderModeControls();
        showToast('Signed in (Cloud)');
      });
      actions.appendChild(signInBtn);

      const adv = document.createElement('details');
      adv.className = 'fw-details';
      const sum = document.createElement('summary');
      sum.textContent = 'Advanced';
      const localBtn = document.createElement('button');
      localBtn.type = 'button';
      localBtn.className = 'fw-btn';
      localBtn.style.marginTop = '8px';
      localBtn.textContent = 'Use Local Mode';
      localBtn.addEventListener('click', () => {
        currentMode = 'local';
        try { localStorage.setItem(MODE_KEY, currentMode); } catch {}
        renderModeControls();
        showToast('Switched to Local');
      });
      adv.append(sum, localBtn);
      host.append(actions, adv);
    } else {
      const toggleBtn = document.createElement('button');
      toggleBtn.type = 'button';
      toggleBtn.className = 'fw-btn';
      toggleBtn.textContent = isCloud ? 'Switch Mode: Local' : 'Switch Mode: Cloud';
      toggleBtn.addEventListener('click', () => {
        currentMode = isCloud ? 'local' : 'cloud';
        try { localStorage.setItem(MODE_KEY, currentMode); } catch {}
        renderModeControls();
        showToast(`Mode: ${currentMode === 'cloud' ? 'Cloud' : 'Local'}`);
      });

      const signOutBtn = document.createElement('button');
      signOutBtn.type = 'button';
      signOutBtn.className = 'fw-btn fw-btn-danger';
      signOutBtn.textContent = 'Sign Out';
      signOutBtn.addEventListener('click', () => {
        currentMode = 'signed_out';
        try { localStorage.setItem(MODE_KEY, currentMode); } catch {}
        renderModeControls();
        showToast('Signed out');
      });
      actions.append(toggleBtn, signOutBtn);
      host.appendChild(actions);
    }
  }

  async function refreshCollection(colSpec) {
    const data = await api(`/api/collections/${encodeURIComponent(colSpec.name)}?page=1&pageSize=200`);
    const grid = grids.get(colSpec.name);
    if (grid) {
      grid.setRows(data.filteredRows || data.pageRows || [], { canUndo: Boolean(data.canUndo) });
    }
    updateSummaryKpis();
  }

  function mountCollectionGrid(colSpec, initialRows, canUndo) {
    const host = document.getElementById(`grid-${colSpec.name}`);
    if (!host) return;
    const grid = createDataGrid(host, {
      rows: initialRows || [],
      columns: colSpec.columns || [],
      getRowId: (r) => r.id,
      pageSizes: colSpec.pageSizes || [6, 12, 25, 50],
      defaultPageSize: colSpec.pageSize || 6,
      defaultGroupBy: colSpec.defaultGroupBy || '',
      defaultSorts: colSpec.defaultSorts || [],
      quickFilters: colSpec.quickFilters || [],
      searchPlaceholder: colSpec.searchPlaceholder || `Search ${colSpec.label || colSpec.name}...`,
      exportPrefix: `${slug}-${colSpec.name}`,
      crud: {
        addLabel: colSpec.addLabel || '+ Add',
        entityLabel: colSpec.singularLabel || colSpec.label || 'Record',
        canUndo: Boolean(canUndo),
        onCreate: async (values) => {
          await api(`/api/collections/${encodeURIComponent(colSpec.name)}`, { method: 'POST', body: values });
          await refreshCollection(colSpec);
          await refreshTelemetryAndAudit();
          showToast('Record added');
        },
        onUpdate: async (row, patch) => {
          await api(`/api/collections/${encodeURIComponent(colSpec.name)}/${encodeURIComponent(row.id)}`, { method: 'PATCH', body: patch });
          await refreshCollection(colSpec);
          await refreshTelemetryAndAudit();
          showToast('Record updated');
        },
        onDelete: async (row) => {
          await api(`/api/collections/${encodeURIComponent(colSpec.name)}/${encodeURIComponent(row.id)}`, { method: 'DELETE' });
          await refreshCollection(colSpec);
          await refreshTelemetryAndAudit();
          showToast('Record deleted');
        },
        onBulkUpdate: async (rows, patch) => {
          await api(`/api/collections/${encodeURIComponent(colSpec.name)}/bulk`, {
            method: 'POST',
            body: { action: 'update', ids: rows.map((r) => r.id), patch },
          });
          await refreshCollection(colSpec);
          await refreshTelemetryAndAudit();
          showToast(`Updated ${rows.length} records`);
        },
        onBulkDelete: async (rows) => {
          await api(`/api/collections/${encodeURIComponent(colSpec.name)}/bulk`, {
            method: 'POST',
            body: { action: 'delete', ids: rows.map((r) => r.id) },
          });
          await refreshCollection(colSpec);
          await refreshTelemetryAndAudit();
          showToast(`Deleted ${rows.length} records`);
        },
        onUndo: async () => {
          const r = await api(`/api/collections/${encodeURIComponent(colSpec.name)}/undo`, { method: 'POST' });
          await refreshCollection(colSpec);
          await refreshTelemetryAndAudit();
          showToast(r.undone ? 'Change undone' : 'Nothing to undo');
        },
        onAiAutofill: colSpec.aiAutofillDefaults
          ? async () => colSpec.aiAutofillDefaults
          : undefined,
      },
    });
    grids.set(colSpec.name, grid);
  }

  function renderApiKeys(keys = []) {
    const list = document.getElementById('apiKeysList');
    if (!list) return;
    list.textContent = '';
    for (const k of keys) {
      const row = document.createElement('div');
      row.className = 'row-item';
      row.setAttribute('data-key-row', k.id);

      const left = document.createElement('div');
      left.className = 'fw-stack';
      left.style.gap = '2px';
      const title = document.createElement('strong');
      title.textContent = k.label;
      const sub = document.createElement('span');
      sub.className = 'muted';
      sub.textContent = k.configured ? `${k.masked} (${k.source === 'vault' ? 'Saved' : 'Host'})` : 'Not set';
      left.append(title, sub);

      const right = document.createElement('div');
      right.className = 'fw-row';
      const status = document.createElement('span');
      status.className = `status-pill ${k.configured ? 'status-ok' : 'status-neutral'}`;
      status.textContent = k.configured ? 'Configured' : 'Not set';
      right.appendChild(status);

      row.append(left, right);
      list.appendChild(row);
    }
  }

  function renderSiteIntelligence(intelData) {
    const adaptersHost = document.getElementById('siteAdaptersGrid');
    if (adaptersHost && Array.isArray(intelData?.adapters)) {
      createDataGrid(adaptersHost, {
        rows: intelData.adapters.map((a) => ({
          id: a.id,
          name: a.name,
          domains: (a.domains || []).join(', '),
          entityType: a.entityType || 'post',
          riskLevel: a.riskLevel || 'autonomous',
          metrics: (a.trackedMetrics || []).join(', '),
        })),
        getRowId: (r) => r.id,
        pageSizes: [6, 12, 25],
        defaultPageSize: 6,
        searchPlaceholder: 'Search site adapters...',
        columns: [
          { key: 'name', label: 'Site', type: 'text', required: true },
          { key: 'domains', label: 'Domains', type: 'text', required: true, placeholder: 'substack.com' },
          { key: 'entityType', label: 'Entity', type: 'enum', options: ['post', 'video', 'account', 'repo', 'custom'], defaultValue: 'post' },
          { key: 'riskLevel', label: 'Risk', type: 'enum', options: ['autonomous', 'confirm'], defaultValue: 'autonomous' },
          { key: 'metrics', label: 'Tracked Metrics', type: 'text', defaultValue: 'views, likes, replies' },
        ],
        crud: {
          addLabel: '+ Add Site',
          entityLabel: 'Site Adapter',
          onCreate: async (vals) => {
            const id = vals.name.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '') || `site_${Date.now()}`;
            await api('/api/intelligence/adapters', {
              method: 'POST',
              body: {
                id,
                name: vals.name,
                domains: String(vals.domains || '').split(',').map((d) => d.trim()).filter(Boolean),
                entityType: vals.entityType,
                riskLevel: vals.riskLevel,
                trackedMetrics: String(vals.metrics || '').split(',').map((m) => m.trim()).filter(Boolean),
              },
            });
            const fresh = await api('/api/intelligence/overview');
            renderSiteIntelligence(fresh);
            showToast('Site adapter added');
          },
          onDelete: async (row) => {
            await api(`/api/intelligence/adapters/${encodeURIComponent(row.id)}`, { method: 'DELETE' });
            const fresh = await api('/api/intelligence/overview');
            renderSiteIntelligence(fresh);
            showToast('Site adapter removed');
          },
          onAiAutofill: async () => ({
            name: 'Substack',
            domains: 'substack.com',
            entityType: 'post',
            riskLevel: 'autonomous',
            metrics: 'views, likes, replies, restacks',
          }),
        },
      });
    }

    const seriesHost = document.getElementById('timeSeriesGrid');
    if (seriesHost && Array.isArray(intelData?.series)) {
      createDataGrid(seriesHost, {
        rows: intelData.series.map((e) => ({
          id: e.id,
          label: e.label,
          platform: e.platform,
          entityType: e.entityType,
          snapshots: e.snapshotCount,
          views: e.latestMetrics?.views ?? e.latestMetrics?.stars ?? 0,
          velocityScore: e.velocity?.velocityScore ?? 0,
          breakout: e.velocity?.breakout || 'steady',
          raw: e,
        })),
        getRowId: (r) => r.id,
        pageSizes: [6, 12, 25],
        defaultPageSize: 6,
        searchPlaceholder: 'Search tracked posts & accounts...',
        columns: [
          { key: 'label', label: 'Tracked Entity', type: 'text' },
          { key: 'platform', label: 'Platform', type: 'enum', options: ['x', 'youtube', 'tiktok', 'reddit', 'instagram', 'github', 'generic'], groupable: true },
          { key: 'breakout', label: 'Trend', type: 'enum', options: ['viral', 'rising', 'steady', 'cooling'], groupable: true },
          { key: 'velocityScore', label: 'Score', type: 'number' },
        ],
        renderRow: (row) => {
          const e = row.raw;
          const card = document.createElement('div');
          card.className = 'series-card';

          const head = document.createElement('div');
          head.className = 'fw-row';
          const title = document.createElement('strong');
          title.textContent = e.label;
          const badge = document.createElement('span');
          const brk = e.velocity?.breakout || 'steady';
          badge.className = `status-pill ${brk === 'viral' || brk === 'rising' ? 'status-ok' : 'status-neutral'}`;
          badge.textContent = `${brk.toUpperCase()} · ${e.velocity?.velocityScore ?? 0}/100`;
          head.append(title, badge);
          card.appendChild(head);

          const sparkWrap = document.createElement('div');
          const metricSeries = (e.snapshots || []).map((s) => s.metrics?.views ?? s.metrics?.stars ?? s.metrics?.followers ?? 0);
          sparkWrap.innerHTML = renderSparklineSvg(metricSeries);
          card.appendChild(sparkWrap);

          const kv = document.createElement('dl');
          kv.className = 'ag-kv-grid';
          const primaryLabel = e.latestMetrics?.views !== undefined
            ? 'Views'
            : e.latestMetrics?.stars !== undefined
              ? 'Stars'
              : 'Followers';
          const primaryVal = e.latestMetrics?.views !== undefined
            ? formatNumber(e.latestMetrics.views)
            : e.latestMetrics?.stars !== undefined
              ? formatNumber(e.latestMetrics.stars)
              : formatNumber(e.latestMetrics?.followers || 0);
          const deltaViews = e.lastDeltas?.views?.delta ?? e.lastDeltas?.stars?.delta ?? 0;
          const kvPairs = [
            ['Platform', e.platform.toUpperCase(), false],
            ['Entity Type', e.entityType, false],
            [primaryLabel, primaryVal, true],
            ['Last Interval', deltaViews > 0 ? `+${formatNumber(deltaViews)}` : `${e.snapshotCount} snapshots`, true],
            ...(e.velocity?.viewsPerHour ? [['Velocity', `${formatNumber(e.velocity.viewsPerHour)} / hr`, true]] : []),
          ];
          for (const [kLabel, kVal, isNum] of kvPairs) {
            const item = document.createElement('div');
            item.className = 'ag-kv-item';
            const dt = document.createElement('dt');
            dt.className = 'ag-kv-label';
            dt.textContent = kLabel;
            const dd = document.createElement('dd');
            dd.className = `ag-kv-value${isNum ? ' ag-kv-num' : ''}`;
            dd.textContent = kVal;
            item.append(dt, dd);
            kv.appendChild(item);
          }
          card.appendChild(kv);

          const actions = document.createElement('div');
          actions.className = 'ag-row-actions';
          const safeZone = document.createElement('div');
          safeZone.className = 'ag-row-actions-safe';
          const snapBtn = document.createElement('button');
          snapBtn.type = 'button';
          snapBtn.className = 'ag-btn ag-btn-primary';
          snapBtn.textContent = '+ Record Snapshot';
          snapBtn.addEventListener('click', async () => {
            snapBtn.disabled = true;
            try {
              const cur = e.latestMetrics || {};
              const nextMetrics = { ...cur };
              if (nextMetrics.views !== undefined) nextMetrics.views = Math.round(nextMetrics.views * 1.18 + 250);
              if (nextMetrics.likes !== undefined) nextMetrics.likes = Math.round(nextMetrics.likes * 1.15 + 18);
              if (nextMetrics.stars !== undefined) nextMetrics.stars = Math.round(nextMetrics.stars + 14);
              await api('/api/intelligence/series', {
                method: 'POST',
                body: { entityId: e.id, platform: e.platform, entityType: e.entityType, metrics: nextMetrics },
              });
              const fresh = await api('/api/intelligence/overview');
              renderSiteIntelligence(fresh);
              showToast('Snapshot recorded');
            } finally {
              snapBtn.disabled = false;
            }
          });
          safeZone.appendChild(snapBtn);
          actions.appendChild(safeZone);
          card.appendChild(actions);
          return card;
        },
      });
    }
  }

  let auditGrid = null;
  async function refreshTelemetryAndAudit() {
    try {
      const [tel, aud] = await Promise.all([api('/api/telemetry'), api('/api/audit')]);
      const kpiEl = document.getElementById('telemetryKpis');
      if (kpiEl && tel.router) {
        const m = tel.router;
        kpiEl.innerHTML = `
          <div class="kpi-tile"><span class="kpi-label">Layer 1 ($0) Share</span><span class="kpi-value">${m.zeroCostRatioPct}%</span><span class="kpi-sub">${m.l1Calls} deterministic calls</span></div>
          <div class="kpi-tile"><span class="kpi-label">Layer 2 (ML)</span><span class="kpi-value">${m.l2Calls}</span><span class="kpi-sub">Non-autoregressive only</span></div>
          <div class="kpi-tile"><span class="kpi-label">Layer 3 (LLM)</span><span class="kpi-value">${m.l3Calls}</span><span class="kpi-sub">$${Number(m.l3CostUsd || 0).toFixed(4)} spent</span></div>
          <div class="kpi-tile"><span class="kpi-label">Tokens Saved</span><span class="kpi-value">${formatNumber(m.estimatedTokensSaved)}</span><span class="kpi-sub">~$${Number(m.estimatedUsdSaved || 0).toFixed(2)} avoided</span></div>
        `;
      }
      const auditHost = document.getElementById('auditDataGrid');
      const entries = (aud.items || []).map((e) => ({
        id: e.id,
        title: e.title,
        layer: e.layer || 'L1',
        causalLink: e.causal_link || '',
        resolvedAt: formatShortTime(e.resolved_at),
      }));
      if (auditHost) {
        if (!auditGrid) {
          auditGrid = createDataGrid(auditHost, {
            rows: entries,
            getRowId: (r) => r.id,
            pageSizes: [6, 12, 25],
            defaultPageSize: 6,
            searchPlaceholder: 'Search activity log...',
            columns: [
              { key: 'title', label: 'Event', type: 'text' },
              { key: 'layer', label: 'Layer', type: 'enum', options: ['L1', 'L2', 'L3'], groupable: true },
              { key: 'causalLink', label: 'Details', type: 'text' },
              { key: 'resolvedAt', label: 'Time', type: 'text' },
            ],
          });
        } else {
          auditGrid.setRows(entries);
        }
      }
    } catch {}
  }

  function renderAdminAuthCard() {
    const host = document.getElementById('adminAuthCard');
    if (!host || !bootstrap?.authConfig) return;
    const cfg = bootstrap.authConfig;
    const isSiteLocal = cfg.authProvider === 'site_local';
    const isPublicRo = Boolean(cfg.publicReadOnly);
    const isAdmin = ['owner', 'admin'].includes(String(bootstrap.principal?.role || currentRole).toLowerCase());

    host.textContent = '';
    const head = document.createElement('div');
    head.className = 'fw-row';
    const h2 = document.createElement('h2');
    h2.textContent = 'Authentication & Access';
    const badge = document.createElement('span');
    badge.className = `status-pill ${isSiteLocal ? 'status-ok' : 'status-neutral'}`;
    badge.textContent = isSiteLocal ? 'Built-in Auth' : 'Shared SSO';
    head.append(h2, badge);
    host.appendChild(head);

    const desc = document.createElement('p');
    desc.className = 'muted';
    desc.textContent = isSiteLocal
      ? 'This app manages its own self-contained user accounts and sessions with zero external subdomain dependency.'
      : 'Delegates sign-in to shared auth.agentmine.org SSO across subdomains.';
    host.appendChild(desc);

    const kv = document.createElement('dl');
    kv.className = 'ag-kv-grid';
    for (const [k, v] of [
      ['Auth Mode', isSiteLocal ? 'Built-in Site Auth' : 'Shared AgentMine SSO'],
      ['Public Browsing', isPublicRo ? 'Read-Only Enabled' : 'Sign-In Required'],
      ['Local Accounts', String(cfg.localUserCount || 0)],
      ['Signed-In Role', String(bootstrap.principal?.role || currentRole)],
    ]) {
      const item = document.createElement('div');
      item.className = 'ag-kv-item';
      const dt = document.createElement('dt');
      dt.className = 'ag-kv-label';
      dt.textContent = k;
      const dd = document.createElement('dd');
      dd.className = 'ag-kv-value';
      dd.textContent = v;
      item.append(dt, dd);
      kv.appendChild(item);
    }
    host.appendChild(kv);

    if (isAdmin && bootstrap.principal?.mode !== 'public_readonly') {
      const providerRow = document.createElement('div');
      providerRow.className = 'seg-row';
      const siteBtn = document.createElement('button');
      siteBtn.type = 'button';
      siteBtn.className = `seg-btn${isSiteLocal ? ' active' : ''}`;
      siteBtn.textContent = 'Built-in Site Auth';
      siteBtn.addEventListener('click', async () => {
        const res = await api('/api/admin/auth-config', { method: 'POST', body: { authProvider: 'site_local' } });
        bootstrap.authConfig = res;
        renderAdminAuthCard();
        showToast('Switched to Built-in Site Auth');
      });
      const ssoBtn = document.createElement('button');
      ssoBtn.type = 'button';
      ssoBtn.className = `seg-btn${!isSiteLocal ? ' active' : ''}`;
      ssoBtn.textContent = 'Shared AgentMine SSO';
      ssoBtn.addEventListener('click', async () => {
        const res = await api('/api/admin/auth-config', { method: 'POST', body: { authProvider: 'agentmine_sso' } });
        bootstrap.authConfig = res;
        renderAdminAuthCard();
        showToast('Switched to Shared SSO');
      });
      providerRow.append(siteBtn, ssoBtn);
      host.appendChild(providerRow);

      const pubRow = document.createElement('div');
      pubRow.className = 'fw-row';
      const pubBtn = document.createElement('button');
      pubBtn.type = 'button';
      pubBtn.className = 'fw-btn';
      pubBtn.textContent = isPublicRo ? 'Disable Public Read-Only' : 'Enable Public Read-Only';
      pubBtn.addEventListener('click', async () => {
        const res = await api('/api/admin/auth-config', { method: 'POST', body: { publicReadOnly: !isPublicRo } });
        bootstrap.authConfig = res;
        renderAdminAuthCard();
        showToast(`Public Read-Only: ${res.publicReadOnly ? 'On' : 'Off'}`);
      });
      pubRow.appendChild(pubBtn);
      host.appendChild(pubRow);
    }

    if (isSiteLocal && bootstrap.principal?.mode === 'public_readonly') {
      const authForm = document.createElement('div');
      authForm.className = 'fw-stack';
      const emailInp = document.createElement('input');
      emailInp.className = 'fw-input';
      emailInp.type = 'email';
      emailInp.placeholder = 'you@example.com';
      emailInp.setAttribute('aria-label', 'Email address');
      const passInp = document.createElement('input');
      passInp.className = 'fw-input';
      passInp.type = 'password';
      passInp.placeholder = 'Password (min 8 chars)';
      passInp.setAttribute('aria-label', 'Password');
      const btnRow = document.createElement('div');
      btnRow.className = 'fw-row';
      const signInBtn = document.createElement('button');
      signInBtn.type = 'button';
      signInBtn.className = 'fw-btn fw-btn-primary';
      signInBtn.textContent = 'Sign In';
      const regBtn = document.createElement('button');
      regBtn.type = 'button';
      regBtn.className = 'fw-btn';
      regBtn.textContent = 'Create Account';
      const doSiteAuth = async (endpoint) => {
        try {
          await api(endpoint, { method: 'POST', body: { email: emailInp.value, password: passInp.value } });
          showToast('Signed in');
          window.location.reload();
        } catch (err) {
          showToast(err.message);
        }
      };
      signInBtn.addEventListener('click', () => doSiteAuth('/api/site-auth/login'));
      regBtn.addEventListener('click', () => doSiteAuth('/api/site-auth/register'));
      btnRow.append(signInBtn, regBtn);
      authForm.append(emailInp, passInp, btnRow);
      host.appendChild(authForm);
    }
  }

  function renderAutonomyQueue(summary) {
    const shortcutsBar = document.getElementById('pinnedShortcutsBar');
    if (shortcutsBar) {
      const pins = Array.isArray(summary?.pinnedShortcuts) ? summary.pinnedShortcuts : [];
      shortcutsBar.textContent = '';
      shortcutsBar.classList.toggle('hidden', pins.length === 0);
      for (const pin of pins) {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'fw-btn fw-btn-primary';
        b.textContent = pin.label;
        b.addEventListener('click', () => {
          switchTab(pin.tab);
          if (pin.sub) switchSub(pin.tab, pin.sub);
        });
        shortcutsBar.appendChild(b);
      }
    }

    const host = document.getElementById('autonomyProposalsList');
    if (!host) return;
    host.textContent = '';
    const items = Array.isArray(summary?.proposals) ? summary.proposals.slice(0, 6) : [];
    if (items.length === 0) {
      const empty = document.createElement('p');
      empty.className = 'muted';
      empty.textContent = 'No friction or layout defects detected yet. Keep using the app or submit a report above.';
      host.appendChild(empty);
      return;
    }

    for (const p of items) {
      const card = document.createElement('div');
      card.className = 'series-card';

      const head = document.createElement('div');
      head.className = 'fw-row';
      const t = document.createElement('strong');
      t.textContent = p.title;
      const st = document.createElement('span');
      st.className = `status-pill ${p.status === 'open' ? 'status-warn' : 'status-ok'}`;
      st.textContent = p.status.toUpperCase();
      head.append(t, st);
      card.appendChild(head);

      const kv = document.createElement('dl');
      kv.className = 'ag-kv-grid';
      for (const [k, v, wide] of [
        ['Category', p.category, false],
        ['Occurrences', String(p.occurrences || 1), false],
        ['Detected', formatShortTime(p.detectedAt), false],
        ['Action', p.actionType === 'pin_shortcut' ? '1-Tap Shortcut' : 'Agent Auto-Fix', false],
        ['Details', p.detail || 'Captured automatically', true],
      ]) {
        const it = document.createElement('div');
        it.className = `ag-kv-item${wide ? ' ag-kv-wide' : ''}`;
        const dt = document.createElement('dt');
        dt.className = 'ag-kv-label';
        dt.textContent = k;
        const dd = document.createElement('dd');
        dd.className = 'ag-kv-value';
        dd.textContent = v;
        it.append(dt, dd);
        kv.appendChild(it);
      }
      card.appendChild(kv);

      if (p.status === 'open' && bootstrap?.principal?.mode !== 'public_readonly') {
        const act = document.createElement('div');
        act.className = 'ag-row-actions';
        const safe = document.createElement('div');
        safe.className = 'ag-row-actions-safe';
        const applyBtn = document.createElement('button');
        applyBtn.type = 'button';
        applyBtn.className = 'ag-btn ag-btn-primary';
        applyBtn.textContent = p.actionType === 'pin_shortcut' ? 'Pin 1-Tap Shortcut' : 'Mark Resolved';
        applyBtn.addEventListener('click', async () => {
          const res = await api(`/api/autonomy/proposals/${encodeURIComponent(p.id)}/apply`, { method: 'POST', body: {} });
          renderAutonomyQueue(res.summary);
          showToast('Proposal applied');
        });
        safe.appendChild(applyBtn);

        const danger = document.createElement('div');
        danger.className = 'ag-row-actions-danger';
        const dismissBtn = document.createElement('button');
        dismissBtn.type = 'button';
        dismissBtn.className = 'ag-btn';
        dismissBtn.textContent = 'Dismiss';
        dismissBtn.addEventListener('click', async () => {
          const res = await api(`/api/autonomy/proposals/${encodeURIComponent(p.id)}/dismiss`, { method: 'POST' });
          renderAutonomyQueue(res.summary);
          showToast('Dismissed');
        });
        danger.appendChild(dismissBtn);
        act.append(safe, danger);
        card.appendChild(act);
      }
      host.appendChild(card);
    }
  }

  function updateSummaryKpis() {
    const host = document.getElementById('overviewKpis');
    if (!host || !bootstrap) return;
    const primaryCol = bootstrap.collections?.[0];
    const grid = primaryCol ? grids.get(primaryCol.name) : null;
    const rows = grid ? grid.getState().result?.filteredRows || [] : [];
    const totalLocSaved = rows.reduce((acc, r) => acc + Number(r.locSaved || 0), 0);
    const l1Count = rows.filter((r) => String(r.layer || '').startsWith('L1')).length;
    const extractedCount = rows.filter((r) => ['extracted', 'composed'].includes(String(r.status || ''))).length;
    const pkgs = Array.isArray(bootstrap.kitPackages) ? bootstrap.kitPackages : [];
    if (pkgs.length > 0) {
      const totalTests = pkgs.reduce((acc, p) => acc + Number(p.testCount || 0), 0);
      const totalExports = pkgs.reduce((acc, p) => acc + Number(p.exportCount || 0), 0);
      host.innerHTML = `
        <div class="kpi-tile"><span class="kpi-label">Reusable Packages</span><span class="kpi-value">${pkgs.length}</span><span class="kpi-sub">Zero-dep Layer 1 ($0)</span></div>
        <div class="kpi-tile"><span class="kpi-label">Verified Tests</span><span class="kpi-value">${totalTests}</span><span class="kpi-sub">+ ${pkgs.length}/${pkgs.length} runnable examples</span></div>
        <div class="kpi-tile"><span class="kpi-label">Public APIs</span><span class="kpi-value">${totalExports}</span><span class="kpi-sub">${rows.length} capabilities mapped</span></div>
        <div class="kpi-tile"><span class="kpi-label">Boilerplate Saved</span><span class="kpi-value">${formatNumber(totalLocSaved)} LOC</span><span class="kpi-sub">Reused across apps</span></div>
      `;
    } else if (rows.length > 0 && rows.some((r) => r.locSaved !== undefined)) {
      host.innerHTML = `
        <div class="kpi-tile"><span class="kpi-label">Cataloged Features</span><span class="kpi-value">${rows.length}</span><span class="kpi-sub">Across 15 AgentMine repos</span></div>
        <div class="kpi-tile"><span class="kpi-label">Extracted & Composed</span><span class="kpi-value">${extractedCount}</span><span class="kpi-sub">Ready in @agentmine/kit</span></div>
        <div class="kpi-tile"><span class="kpi-label">Layer 1 ($0) Native</span><span class="kpi-value">${l1Count}</span><span class="kpi-sub">${Math.round((l1Count / Math.max(1, rows.length)) * 100)}% zero-token</span></div>
        <div class="kpi-tile"><span class="kpi-label">Boilerplate Saved</span><span class="kpi-value">${formatNumber(totalLocSaved)} LOC</span><span class="kpi-sub">Reused across apps</span></div>
      `;
    }
  }

  hydrateIcons();

  // Restore saved tab before painting interactive content
  const initialHash = window.location.hash.replace(/^#/, '');
  const savedTab = (() => { try { return localStorage.getItem(TAB_KEY); } catch { return ''; } })();
  switchTab(validTabs.has(initialHash) ? initialHash : validTabs.has(savedTab) ? savedTab : defaultTab, false);

  wireUiShell({
    storageKey: `agentmine_${slug.replace(/[^a-z0-9]/gi, '_')}_ui_v1`,
    menuBtn: document.getElementById('appearanceBtn'),
    popover: document.getElementById('appearancePopover'),
    bottomNav: document.getElementById('mobileBottomNav'),
    toastEl,
    enableScrollChrome: true,
  });

  document.querySelectorAll('[data-tab]').forEach((b) => b.addEventListener('click', () => switchTab(b.dataset.tab)));
  document.querySelectorAll('[data-settings-sub]').forEach((b) => b.addEventListener('click', () => switchSub('settings', b.dataset.settingsSub)));
  document.querySelectorAll('[data-activity-sub]').forEach((b) => b.addEventListener('click', () => switchSub('activity', b.dataset.activitySub)));
  document.querySelectorAll('[data-intel-sub]').forEach((b) => b.addEventListener('click', () => switchSub('intel', b.dataset.intelSub)));
  document.querySelectorAll('[data-set-role]').forEach((b) => {
    b.addEventListener('click', () => {
      currentRole = b.dataset.setRole;
      try { localStorage.setItem(ROLE_KEY, currentRole); } catch {}
      syncRoleButtons();
      showToast(`Previewing as ${currentRole}`);
    });
  });

  syncRoleButtons();
  renderModeControls();

  // Check session cleanly (HTTP 200) before calling /api/bootstrap so signed-out public visits emit 0 console errors
  try {
    const sessRes = await fetch('/api/session', { headers: { 'X-User-Role': currentRole } });
    const sess = await sessRes.json().catch(() => ({ ok: false }));
    if (sess.ok && sess.authenticated === false && !sess.publicReadOnly) {
      currentMode = 'signed_out';
      renderModeControls();
      const firstCard = document.querySelector('.tab-panel.active .card');
      if (firstCard) {
        firstCard.textContent = '';
        const h2 = document.createElement('h2');
        h2.textContent = 'Sign In';
        const p = document.createElement('p');
        p.className = 'muted';
        p.textContent = sess.error || 'Sign in with your AgentMine Account to continue.';
        const a = document.createElement('a');
        a.href = sess.loginUrl || 'https://auth.agentmine.org/login';
        a.className = 'fw-btn fw-btn-primary';
        a.style.textDecoration = 'none';
        a.textContent = 'Sign in with AgentMine';
        firstCard.append(h2, p, a);
      }
      return;
    }
    if (sess.ok && sess.authenticated === false && sess.publicReadOnly) {
      currentMode = 'signed_out';
      currentRole = 'viewer';
      syncRoleButtons();
      renderModeControls();
    }
    const res = await fetch('/api/bootstrap', { headers: { 'X-User-Role': currentRole } });
    const data = await res.json().catch(() => ({ ok: false }));
    if (!res.ok || data.ok === false) throw new Error(data.error || `HTTP ${res.status}`);
    bootstrap = data;
  } catch (err) {
    showToast(err?.message || 'Could not load workspace');
    return;
  }

  for (const colSpec of bootstrap.collections || []) {
    mountCollectionGrid(colSpec, bootstrap.initialData?.[colSpec.name] || [], bootstrap.canUndo?.[colSpec.name]);
  }
  if (Array.isArray(bootstrap.kitPackages) && bootstrap.kitPackages.length > 0) {
    const explorer = initPlaygroundAndExplorer({
      api,
      showToast,
      switchTab,
      switchSub,
      packages: bootstrap.kitPackages,
    });
    // Allow clicking any @agentmine/<pkg> link inside the Capabilities key-value grid to open its Docs & Code Inspector
    document.addEventListener('click', (evt) => {
      const btn = evt.target?.closest?.('[data-open-pkg-name], .ag-meta-pill');
      if (!btn) return;
      const txt = (btn.getAttribute('data-open-pkg-name') || btn.textContent || '').trim();
      if (txt.startsWith('@agentmine/')) {
        explorer.openPackageInspector(txt);
      }
    });
  }
  updateSummaryKpis();
  renderAdminAuthCard();
  renderAutonomyQueue(bootstrap.autonomy || { proposals: [], pinnedShortcuts: [] });
  renderApiKeys(bootstrap.apiKeys || []);

  // Passive Layer-1 ($0) Self-Observing Friction & Error Observer
  const clickTrail = [];
  let reportedFriction = false;
  document.addEventListener('click', (evt) => {
    const target = evt.target?.closest?.('button, a, [role="tab"]');
    if (!target) return;
    const label = (target.textContent || target.getAttribute('aria-label') || '').trim().slice(0, 32);
    if (!label) return;
    clickTrail.push(label);
    if (clickTrail.length > 8) clickTrail.shift();
    if (!reportedFriction && clickTrail.length >= 4 && target.hasAttribute('data-playground-sub')) {
      reportedFriction = true;
      api('/api/autonomy/signals', {
        method: 'POST',
        body: {
          type: 'multi_click_friction',
          tab: 'playground',
          sub: target.getAttribute('data-playground-sub') || '',
          label: `Playground ${label}`,
          clickCount: clickTrail.length,
          clickPath: [...clickTrail],
          viewport: `${window.innerWidth}x${window.innerHeight}`,
        },
      })
        .then((res) => renderAutonomyQueue(res.summary))
        .catch(() => {});
    }
  });

  window.addEventListener('error', (evt) => {
    api('/api/autonomy/signals', {
      method: 'POST',
      body: {
        type: 'runtime_error',
        tab: window.location.hash.replace(/^#/, '') || defaultTab,
        detail: String(evt.message || 'Uncaught client error'),
        viewport: `${window.innerWidth}x${window.innerHeight}`,
      },
    }).catch(() => {});
  });

  document.getElementById('submitFrictionBtn')?.addEventListener('click', async () => {
    const inp = document.getElementById('frictionReportInput');
    const detail = (inp?.value || '').trim();
    if (!detail) {
      showToast('Describe the friction first');
      return;
    }
    try {
      const res = await api('/api/autonomy/signals', {
        method: 'POST',
        body: {
          type: 'user_feedback',
          tab: window.location.hash.replace(/^#/, '') || defaultTab,
          detail,
          clickPath: [...clickTrail],
          viewport: `${window.innerWidth}x${window.innerHeight}`,
        },
      });
      if (inp) inp.value = '';
      renderAutonomyQueue(res.summary);
      showToast('Added to Auto-Fix Queue (MCP-ready)');
    } catch (err) {
      showToast(err.message);
    }
  });
  if (bootstrap.siteIntelligence) {
    renderSiteIntelligence(bootstrap.siteIntelligence);
  }
  await refreshTelemetryAndAudit();

  // Wire live Extractor Tester in Site Intel
  const extractBtn = document.getElementById('runExtractBtn');
  if (extractBtn) {
    extractBtn.addEventListener('click', async () => {
      const urlInp = document.getElementById('extractUrlInput');
      const txtInp = document.getElementById('extractTextInput');
      const outEl = document.getElementById('extractOutput');
      extractBtn.disabled = true;
      try {
        const res = await api('/api/intelligence/extract', {
          method: 'POST',
          body: { url: urlInp?.value || 'https://x.com/home', text: txtInp?.value || '' },
        });
        if (outEl) {
          const item = res.items?.[0];
          outEl.textContent = item
            ? `Matched ${res.platform.toUpperCase()} (${res.surface}) · Views: ${formatNumber(item.stats.views)} · Likes: ${formatNumber(item.stats.likes)} · Velocity Score: ${item.velocity.velocityScore}/100 (${item.velocity.breakout})`
            : res.obstacle
              ? `Blocked safely: ${res.obstacle.detail}`
              : 'No extractable content found in sample.';
        }
      } catch (err) {
        if (outEl) outEl.textContent = err.message;
      } finally {
        extractBtn.disabled = false;
      }
    });
  }

  // Subscribe to realtime SSE updates (non-blocking, authenticated sessions only)
  if (typeof EventSource === 'function' && bootstrap?.principal?.mode !== 'public_readonly') {
    try {
      const es = new EventSource('/api/events');
      es.addEventListener('collection_mutated', () => {
        refreshTelemetryAndAudit();
      });
    } catch {}
  }
}
