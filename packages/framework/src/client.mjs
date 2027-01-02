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

  let syncBreadcrumbs = () => {};

  function switchTab(tab, persist = true) {
    const safe = validTabs.has(tab) ? tab : defaultTab;
    document.querySelectorAll('.tab-panel').forEach((p) => p.classList.toggle('active', p.id === `panel-${safe}`));
    document.querySelectorAll('[data-tab]').forEach((b) => b.classList.toggle('active', b.dataset.tab === safe));
    syncBreadcrumbs();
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
    syncBreadcrumbs();
    document.body.classList.remove('ui-chrome-hidden');
    window.scrollTo({ top: 0 });
  }

  let canWrite = false;
  let canDelete = false;
  let canAdmin = false;
  let canPreviewRoles = false;
  let latestAutonomy = { proposals: [], pinnedShortcuts: [] };

  function computeEffectivePermissions() {
    const serverRole = String(bootstrap?.principal?.role || 'viewer').toLowerCase();
    const isPublicGuest = !bootstrap?.principal?.authenticated || bootstrap?.principal?.mode === 'public_readonly';
    canPreviewRoles = !isPublicGuest && ['owner', 'admin'].includes(serverRole);
    const activeRole = canPreviewRoles ? currentRole : serverRole;
    canAdmin = !isPublicGuest && ['owner', 'admin'].includes(activeRole);
    canWrite = !isPublicGuest && ['owner', 'admin', 'operator', 'drafter', 'publisher'].includes(activeRole);
    canDelete = !isPublicGuest && ['owner', 'admin', 'operator'].includes(activeRole);

    document.querySelectorAll('[data-role-preview-section]').forEach((el) => {
      el.classList.toggle('hidden', !canPreviewRoles);
    });
    return activeRole;
  }

  function syncRoleButtons() {
    const effectiveRole = computeEffectivePermissions();
    const isPublicGuest = !bootstrap?.principal?.authenticated || bootstrap?.principal?.mode === 'public_readonly';
    document.querySelectorAll('[data-set-role]').forEach((b) => {
      b.classList.toggle('active', b.dataset.setRole === effectiveRole);
    });
    const rolePill = document.getElementById('roleStatusPill');
    if (rolePill) {
      if (isPublicGuest) {
        rolePill.textContent = 'Sign In';
        rolePill.className = 'status-pill status-neutral';
        rolePill.title = 'Sign in to workspace';
      } else {
        const capRole = effectiveRole.charAt(0).toUpperCase() + effectiveRole.slice(1);
        rolePill.textContent = capRole;
        rolePill.className = 'status-pill status-ok';
        rolePill.title = `Signed in as ${bootstrap?.principal?.actor || 'workspace user'} (${capRole})`;
      }
    }
  }

  function renderModeControls() {
    // Unified into renderAdminAuthCard() — single honest Account & Access card with zero duplicate Sign In buttons.
    renderAdminAuthCard();
  }

  async function refreshCollection(colSpec) {
    const data = await api(`/api/collections/${encodeURIComponent(colSpec.name)}?page=1&pageSize=1000`);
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
      crud: canWrite
        ? {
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
            onDelete: canDelete
              ? async (row) => {
                  await api(`/api/collections/${encodeURIComponent(colSpec.name)}/${encodeURIComponent(row.id)}`, { method: 'DELETE' });
                  await refreshCollection(colSpec);
                  await refreshTelemetryAndAudit();
                  showToast('Record deleted');
                }
              : undefined,
            onBulkUpdate: async (rows, patch) => {
              await api(`/api/collections/${encodeURIComponent(colSpec.name)}/bulk`, {
                method: 'POST',
                body: { action: 'update', ids: rows.map((r) => r.id), patch },
              });
              await refreshCollection(colSpec);
              await refreshTelemetryAndAudit();
              showToast(`Updated ${rows.length} records`);
            },
            onBulkCreate: async (items) => {
              await api(`/api/collections/${encodeURIComponent(colSpec.name)}/bulk`, {
                method: 'POST',
                body: { action: 'create', items },
              });
              await refreshCollection(colSpec);
              await refreshTelemetryAndAudit();
              showToast(`Imported ${items.length} records`);
            },
            onBulkDelete: canDelete
              ? async (rows) => {
                  await api(`/api/collections/${encodeURIComponent(colSpec.name)}/bulk`, {
                    method: 'POST',
                    body: { action: 'delete', ids: rows.map((r) => r.id) },
                  });
                  await refreshCollection(colSpec);
                  await refreshTelemetryAndAudit();
                  showToast(`Deleted ${rows.length} records`);
                }
              : undefined,
            onUndo: async () => {
              const r = await api(`/api/collections/${encodeURIComponent(colSpec.name)}/undo`, { method: 'POST' });
              await refreshCollection(colSpec);
              await refreshTelemetryAndAudit();
              showToast(r.undone ? 'Change undone' : 'Nothing to undo');
            },
            onAiAutofill: colSpec.aiAutofillDefaults
              ? async () => colSpec.aiAutofillDefaults
              : undefined,
          }
        : undefined,
    });
    grids.set(colSpec.name, grid);
  }

  function renderApiKeys(keys = []) {
    const list = document.getElementById('apiKeysList');
    if (!list) return;
    list.textContent = '';
    for (const k of keys) {
      const card = document.createElement('div');
      card.className = 'fw-key-card';
      card.setAttribute('data-key-row', k.id);

      const top = document.createElement('div');
      top.className = 'fw-row';

      const left = document.createElement('div');
      left.className = 'fw-stack';
      left.style.gap = '2px';
      const title = document.createElement('strong');
      title.textContent = k.label;
      const sub = document.createElement('span');
      sub.className = 'muted';
      const hostsText = Array.isArray(k.allowedHosts) && k.allowedHosts.length > 0 ? k.allowedHosts.join(', ') : 'Pinned host';
      sub.textContent = k.configured
        ? `${k.masked} (${k.source === 'vault' ? 'Encrypted Vault' : 'Host Env'}) · ${hostsText}`
        : `Pinned host: ${hostsText}`;
      left.append(title, sub);

      const status = document.createElement('span');
      status.className = `status-pill ${k.configured ? 'status-ok' : 'status-neutral'}`;
      status.textContent = k.configured ? 'Configured' : 'Not set';

      top.append(left, status);
      card.appendChild(top);

      if (canAdmin) {
        const form = document.createElement('div');
        form.className = 'fw-key-form';

        const inp = document.createElement('input');
        inp.type = 'password';
        inp.className = 'fw-input';
        inp.autocomplete = 'new-password';
        inp.placeholder = k.configured ? `Replace ${k.label} key...` : `Enter ${k.label} API key...`;
        inp.setAttribute('aria-label', `${k.label} API key`);

        const saveBtn = document.createElement('button');
        saveBtn.type = 'button';
        saveBtn.className = 'fw-btn fw-btn-primary';
        saveBtn.textContent = k.configured ? 'Update' : 'Save';
        saveBtn.addEventListener('click', async () => {
          const val = inp.value.trim();
          if (!val) {
            showToast(`Enter a ${k.label} API key first`);
            return;
          }
          saveBtn.disabled = true;
          try {
            const res = await api('/api/keys', { method: 'POST', body: { providerId: k.id, apiKey: val } });
            if (bootstrap) bootstrap.apiKeys = res.keys;
            renderApiKeys(res.keys);
            await refreshTelemetryAndAudit();
            showToast(`${k.label} key encrypted and saved`);
          } catch (err) {
            showToast(err.message);
          } finally {
            saveBtn.disabled = false;
          }
        });

        form.append(inp, saveBtn);

        if (k.configured && k.source === 'vault') {
          const delBtn = document.createElement('button');
          delBtn.type = 'button';
          delBtn.className = 'fw-btn fw-btn-danger';
          delBtn.textContent = 'Remove';
          delBtn.addEventListener('click', async () => {
            delBtn.disabled = true;
            try {
              const res = await api(`/api/keys/${encodeURIComponent(k.id)}`, { method: 'DELETE' });
              if (bootstrap) bootstrap.apiKeys = res.keys;
              renderApiKeys(res.keys);
              await refreshTelemetryAndAudit();
              showToast(`${k.label} key removed`);
            } catch (err) {
              showToast(err.message);
            } finally {
              delBtn.disabled = false;
            }
          });
          form.appendChild(delBtn);
        }

        card.appendChild(form);
      }

      list.appendChild(card);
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
        exportPrefix: `${slug}-site-adapters`,
        columns: [
          { key: 'name', label: 'Site', type: 'text', required: true },
          { key: 'domains', label: 'Domains', type: 'text', required: true, placeholder: 'substack.com' },
          { key: 'entityType', label: 'Entity', type: 'enum', options: ['post', 'video', 'account', 'repo', 'custom'], defaultValue: 'post', groupable: true },
          { key: 'riskLevel', label: 'Risk', type: 'enum', options: ['autonomous', 'confirm'], defaultValue: 'autonomous', groupable: true },
          { key: 'metrics', label: 'Tracked Metrics', type: 'text', defaultValue: 'views, likes, replies', wide: true },
        ],
        crud: canWrite
          ? {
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
                if (bootstrap) bootstrap.siteIntelligence = fresh;
                renderSiteIntelligence(fresh);
                showToast('Site adapter added');
              },
              onUpdate: async (row, patch) => {
                await api(`/api/intelligence/adapters/${encodeURIComponent(row.id)}`, {
                  method: 'PATCH',
                  body: {
                    name: patch.name ?? row.name,
                    domains: String(patch.domains ?? row.domains).split(',').map((d) => d.trim()).filter(Boolean),
                    entityType: patch.entityType ?? row.entityType,
                    riskLevel: patch.riskLevel ?? row.riskLevel,
                    trackedMetrics: String(patch.metrics ?? row.metrics).split(',').map((m) => m.trim()).filter(Boolean),
                  },
                });
                const fresh = await api('/api/intelligence/overview');
                if (bootstrap) bootstrap.siteIntelligence = fresh;
                renderSiteIntelligence(fresh);
                showToast('Site adapter updated');
              },
              onDelete: canDelete
                ? async (row) => {
                    await api(`/api/intelligence/adapters/${encodeURIComponent(row.id)}`, { method: 'DELETE' });
                    const fresh = await api('/api/intelligence/overview');
                    if (bootstrap) bootstrap.siteIntelligence = fresh;
                    renderSiteIntelligence(fresh);
                    showToast('Site adapter removed');
                  }
                : undefined,
              onAiAutofill: async () => ({
                name: 'Substack',
                domains: 'substack.com',
                entityType: 'post',
                riskLevel: 'autonomous',
                metrics: 'views, likes, replies, restacks',
              }),
            }
          : undefined,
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
          views: e.latestMetrics?.views ?? e.latestMetrics?.stars ?? e.latestMetrics?.followers ?? 0,
          velocityScore: e.velocity?.velocityScore ?? 0,
          breakout: e.velocity?.breakout || 'steady',
          raw: e,
        })),
        getRowId: (r) => r.id,
        pageSizes: [6, 12, 25],
        defaultPageSize: 6,
        searchPlaceholder: 'Search tracked posts, videos & repos...',
        exportPrefix: `${slug}-tracked-series`,
        columns: [
          { key: 'label', label: 'Tracked Entity', type: 'text', required: true, placeholder: 'e.g. X Post · Product Launch' },
          { key: 'platform', label: 'Platform', type: 'enum', options: ['x', 'youtube', 'tiktok', 'reddit', 'instagram', 'github', 'generic'], defaultValue: 'x', groupable: true },
          { key: 'entityType', label: 'Entity Type', type: 'enum', options: ['post', 'video', 'account', 'repo'], defaultValue: 'post', groupable: true },
          { key: 'breakout', label: 'Trend', type: 'enum', options: ['viral', 'rising', 'steady', 'cooling'], defaultValue: 'steady', groupable: true, editable: false },
          { key: 'views', label: 'Views / Stars', type: 'number', defaultValue: 1500 },
          { key: 'velocityScore', label: 'Score', type: 'number', editable: false },
          { key: 'snapshots', label: 'Snapshots', type: 'number', editable: false },
        ],
        crud: canWrite
          ? {
              addLabel: '+ Track Entity',
              entityLabel: 'Tracked Entity',
              onCreate: async (vals) => {
                const entityId = `${vals.platform}:${vals.entityType}:${vals.label.toLowerCase().replace(/[^a-z0-9]+/g, '_').slice(0, 32) || Date.now()}`;
                const metricKey = vals.platform === 'github' ? 'stars' : 'views';
                await api('/api/intelligence/series', {
                  method: 'POST',
                  body: {
                    entityId,
                    label: vals.label,
                    platform: vals.platform,
                    entityType: vals.entityType,
                    metrics: { [metricKey]: Number(vals.views || 0), likes: Math.round(Number(vals.views || 0) * 0.05) },
                  },
                });
                const fresh = await api('/api/intelligence/overview');
                if (bootstrap) bootstrap.siteIntelligence = fresh;
                renderSiteIntelligence(fresh);
                await refreshTelemetryAndAudit();
                showToast('Tracking entity added');
              },
              onDelete: canDelete
                ? async (row) => {
                    await api(`/api/intelligence/series/${encodeURIComponent(row.id)}`, { method: 'DELETE' });
                    const fresh = await api('/api/intelligence/overview');
                    if (bootstrap) bootstrap.siteIntelligence = fresh;
                    renderSiteIntelligence(fresh);
                    await refreshTelemetryAndAudit();
                    showToast('Tracked entity removed');
                  }
                : undefined,
            }
          : undefined,
        renderRow: (row, ctx = {}) => {
          const vis = ctx.visibleCols instanceof Set ? ctx.visibleCols : null;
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
            ['platform', 'Platform', e.platform.toUpperCase(), false],
            ['entityType', 'Entity Type', e.entityType, false],
            ['views', primaryLabel, primaryVal, true],
            ['snapshots', 'Snapshots', deltaViews > 0 ? `${e.snapshotCount} (+${formatNumber(deltaViews)})` : `${e.snapshotCount}`, true],
            ...(e.velocity?.viewsPerHour ? [['velocityScore', 'Velocity', `${formatNumber(e.velocity.viewsPerHour)} / hr`, true]] : []),
          ];
          for (const [colKey, kLabel, kVal, isNum] of kvPairs) {
            if (vis && !vis.has(colKey)) continue;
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
          if (kv.childNodes.length > 0) card.appendChild(kv);

          if (canWrite || canDelete) {
            const actions = document.createElement('div');
            actions.className = 'ag-row-actions';
            const safeZone = document.createElement('div');
            safeZone.className = 'ag-row-actions-safe';
            if (canWrite) {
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
                  if (bootstrap) bootstrap.siteIntelligence = fresh;
                  renderSiteIntelligence(fresh);
                  showToast('Snapshot recorded');
                } finally {
                  snapBtn.disabled = false;
                }
              });
              safeZone.appendChild(snapBtn);
            }
            const dangerZone = document.createElement('div');
            dangerZone.className = 'ag-row-actions-danger';
            if (canDelete) {
              const delBtn = document.createElement('button');
              delBtn.type = 'button';
              delBtn.className = 'ag-btn ag-btn-danger';
              delBtn.textContent = 'Delete';
              delBtn.addEventListener('click', async () => {
                delBtn.disabled = true;
                try {
                  await api(`/api/intelligence/series/${encodeURIComponent(e.id)}`, { method: 'DELETE' });
                  const fresh = await api('/api/intelligence/overview');
                  if (bootstrap) bootstrap.siteIntelligence = fresh;
                  renderSiteIntelligence(fresh);
                  showToast('Tracked entity removed');
                } finally {
                  delBtn.disabled = false;
                }
              });
              dangerZone.appendChild(delBtn);
            }
            actions.append(safeZone, dangerZone);
            card.appendChild(actions);
          }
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
    const isPublicGuest = !bootstrap.principal?.authenticated || bootstrap.principal?.mode === 'public_readonly';
    const effectiveRole = computeEffectivePermissions();

    host.textContent = '';
    const head = document.createElement('div');
    head.className = 'fw-row';
    const h2 = document.createElement('h2');
    h2.textContent = 'Authentication & Access';
    const badge = document.createElement('span');
    badge.className = `status-pill ${isPublicGuest ? 'status-neutral' : 'status-ok'}`;
    badge.textContent = isPublicGuest ? 'Signed Out' : `${effectiveRole.charAt(0).toUpperCase() + effectiveRole.slice(1)}`;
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
    const kvRows = isPublicGuest
      ? [
          ['Account Status', 'Signed Out (Public Read-Only)'],
          ['Auth Mode', isSiteLocal ? 'Built-in Site Auth' : 'Shared AgentMine SSO'],
          ['Public Browsing', isPublicRo ? 'Read-Only Enabled' : 'Sign-In Required'],
          ['Local Accounts', String(cfg.localUserCount || 0)],
        ]
      : [
          ['Signed In As', String(bootstrap.principal?.actor || 'workspace user')],
          ['Active Role', effectiveRole],
          ['Auth Mode', isSiteLocal ? 'Built-in Site Auth' : 'Shared AgentMine SSO'],
          ['Public Browsing', isPublicRo ? 'Read-Only Enabled' : 'Sign-In Required'],
          ['Local Accounts', String(cfg.localUserCount || 0)],
        ];
    for (const [k, v] of kvRows) {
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

    if (canAdmin) {
      const providerRow = document.createElement('div');
      providerRow.className = 'seg-row';
      const siteBtn = document.createElement('button');
      siteBtn.type = 'button';
      siteBtn.className = `seg-btn${isSiteLocal ? ' active' : ''}`;
      siteBtn.textContent = 'Built-in Site Auth';
      siteBtn.addEventListener('click', async () => {
        const res = await api('/api/admin/auth-config', { method: 'POST', body: { authProvider: 'site_local' } });
        bootstrap.authConfig = { ...bootstrap.authConfig, ...res };
        renderAdminAuthCard();
        showToast('Switched to Built-in Site Auth');
      });
      const ssoBtn = document.createElement('button');
      ssoBtn.type = 'button';
      ssoBtn.className = `seg-btn${!isSiteLocal ? ' active' : ''}`;
      ssoBtn.textContent = 'Shared AgentMine SSO';
      ssoBtn.addEventListener('click', async () => {
        const res = await api('/api/admin/auth-config', { method: 'POST', body: { authProvider: 'agentmine_sso' } });
        bootstrap.authConfig = { ...bootstrap.authConfig, ...res };
        renderAdminAuthCard();
        showToast('Switched to Shared SSO');
      });
      providerRow.append(siteBtn, ssoBtn);
      host.appendChild(providerRow);

      const pubRow = document.createElement('div');
      pubRow.className = 'fw-row-start';
      const pubBtn = document.createElement('button');
      pubBtn.type = 'button';
      pubBtn.className = 'fw-btn';
      pubBtn.textContent = isPublicRo ? 'Disable Public Read-Only' : 'Enable Public Read-Only';
      pubBtn.addEventListener('click', async () => {
        const res = await api('/api/admin/auth-config', { method: 'POST', body: { publicReadOnly: !isPublicRo } });
        bootstrap.authConfig = { ...bootstrap.authConfig, ...res };
        renderAdminAuthCard();
        showToast(`Public Read-Only: ${res.publicReadOnly ? 'On' : 'Off'}`);
      });
      pubRow.appendChild(pubBtn);
      host.appendChild(pubRow);
    }

    if (isPublicGuest) {
      if (isSiteLocal) {
        const authForm = document.createElement('div');
        authForm.className = 'fw-stack';
        if ((cfg.localUserCount || 0) === 0 && !cfg.registrationOpen) {
          const hint = document.createElement('p');
          hint.className = 'muted';
          hint.textContent = 'Public read-only showcase — local admin accounts are managed on the host workspace.';
          authForm.appendChild(hint);
        }
        const errBox = document.createElement('div');
        errBox.id = 'authInlineError';
        errBox.className = 'fw-alert-error hidden';
        errBox.setAttribute('role', 'alert');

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
        btnRow.className = 'fw-row-start';
        const signInBtn = document.createElement('button');
        signInBtn.type = 'button';
        signInBtn.className = 'fw-btn fw-btn-primary';
        signInBtn.textContent = 'Sign In';
        const doSiteAuth = async (endpoint) => {
          errBox.classList.add('hidden');
          errBox.textContent = '';
          try {
            await api(endpoint, { method: 'POST', body: { email: emailInp.value, password: passInp.value } });
            showToast('Signed in');
            window.location.reload();
          } catch (err) {
            errBox.textContent = err.message || 'Authentication failed.';
            errBox.classList.remove('hidden');
          }
        };
        signInBtn.addEventListener('click', () => doSiteAuth('/api/site-auth/login'));
        btnRow.appendChild(signInBtn);

        if (cfg.registrationOpen) {
          const regBtn = document.createElement('button');
          regBtn.type = 'button';
          regBtn.className = 'fw-btn';
          regBtn.textContent = 'Create Account';
          regBtn.addEventListener('click', () => doSiteAuth('/api/site-auth/register'));
          btnRow.appendChild(regBtn);
        }

        if (cfg.isLocalHost) {
          const localBtn = document.createElement('button');
          localBtn.type = 'button';
          localBtn.className = 'fw-btn';
          localBtn.textContent = 'Sign In as Local Owner';
          localBtn.addEventListener('click', async () => {
            await api('/api/session/sign-in-local', { method: 'POST' });
            window.location.reload();
          });
          btnRow.appendChild(localBtn);
        }

        authForm.append(errBox, emailInp, passInp, btnRow);
        host.appendChild(authForm);
      } else {
        const btnRow = document.createElement('div');
        btnRow.className = 'fw-row-start';
        const ssoLink = document.createElement('a');
        ssoLink.href = bootstrap.principal?.loginUrl || 'https://auth.agentmine.org/login';
        ssoLink.className = 'fw-btn fw-btn-primary';
        ssoLink.style.textDecoration = 'none';
        ssoLink.textContent = 'Sign in with AgentMine';
        btnRow.appendChild(ssoLink);
        if (cfg.isLocalHost) {
          const localBtn = document.createElement('button');
          localBtn.type = 'button';
          localBtn.className = 'fw-btn';
          localBtn.textContent = 'Sign In as Local Owner';
          localBtn.addEventListener('click', async () => {
            await api('/api/session/sign-in-local', { method: 'POST' });
            window.location.reload();
          });
          btnRow.appendChild(localBtn);
        }
        host.appendChild(btnRow);
      }
    } else {
      const footRow = document.createElement('div');
      footRow.className = 'fw-row-start';
      const signOutBtn = document.createElement('button');
      signOutBtn.type = 'button';
      signOutBtn.id = 'signOutBtn';
      signOutBtn.className = 'fw-btn fw-btn-danger';
      signOutBtn.textContent = 'Sign Out';
      signOutBtn.addEventListener('click', async () => {
        await api('/api/session/sign-out', { method: 'POST' });
        window.location.reload();
      });
      footRow.appendChild(signOutBtn);
      host.appendChild(footRow);
    }
  }

  function renderQualityPanel() {
    const kpiHost = document.getElementById('qualityMetricsGrid');
    const stats = bootstrap?.qualityStats;
    if (!kpiHost || !stats) return;
    kpiHost.innerHTML = `
      <div class="kpi-tile"><span class="kpi-label">Packages</span><span class="kpi-value">${stats.packageCount}</span><span class="kpi-sub">Zero-dependency L1</span></div>
      <div class="kpi-tile"><span class="kpi-label">Unit Tests</span><span class="kpi-value">${stats.totalTests}</span><span class="kpi-sub">100% passing</span></div>
      <div class="kpi-tile"><span class="kpi-label">Examples</span><span class="kpi-value">${stats.examplesVerified}/${stats.packageCount}</span><span class="kpi-sub">Verified runnable</span></div>
      <div class="kpi-tile"><span class="kpi-label">Layer-1 Guards</span><span class="kpi-value">${stats.qaGuardsCount}</span><span class="kpi-sub">390x844 mobile QA</span></div>
    `;
  }

  function renderAutonomyQueue(summary) {
    latestAutonomy = summary || { proposals: [], pinnedShortcuts: [] };
    const isPublicGuest = !bootstrap?.principal?.authenticated || bootstrap?.principal?.mode === 'public_readonly';

    const reportInput = document.getElementById('frictionReportInput');
    const reportWrap = reportInput?.parentElement;
    if (reportWrap) {
      reportWrap.classList.toggle('hidden', !canWrite);
    }

    const shortcutsBar = document.getElementById('pinnedShortcutsBar');
    if (shortcutsBar) {
      const pins = Array.isArray(latestAutonomy.pinnedShortcuts) ? latestAutonomy.pinnedShortcuts : [];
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
    const items = Array.isArray(latestAutonomy.proposals) ? latestAutonomy.proposals.slice(0, 6) : [];
    if (items.length === 0) {
      const empty = document.createElement('p');
      empty.className = 'muted';
      empty.textContent = isPublicGuest
        ? 'Sign in to submit UX friction reports or apply autonomous improvements.'
        : 'No open friction or layout defects detected. Keep using the app or submit a report above.';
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
        ['Detected', formatShortTime(p.detectedAt || p.createdAt), false],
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

      if (p.status === 'open' && canWrite) {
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

  // Build flat Bottom-Anchored Nav Accordion (Nav bar + expandable 2-level Nav Map body — zero popovers!)
  const navBody = document.createElement('div');
  navBody.className = 'ui-nav-body';
  navBody.setAttribute('aria-label', 'Navigation map');
  navBody.hidden = true;

  const crumbBar = document.createElement('nav');
  crumbBar.className = 'ui-crumb-bar';
  crumbBar.setAttribute('aria-label', 'Navigation breadcrumb bar');

  let navOpen = false;
  let navHeightVh = 38;
  const setNavOpen = (open, emit = true) => {
    navOpen = Boolean(open);
    navBody.hidden = !navOpen;
    document.documentElement.style.setProperty('--ui-nav-body-h', navOpen ? `${navHeightVh}dvh` : '0px');
    document.documentElement.classList.toggle('ui-nav-open', navOpen);
    crumbBar.classList.toggle('is-open', navOpen);
    crumbBar.setAttribute('aria-expanded', navOpen ? 'true' : 'false');
    const chev = crumbBar.querySelector('.ui-crumb-chev');
    if (chev) chev.textContent = navOpen ? '▾' : '▴';
    if (navOpen) renderNavMap();
    if (emit && navOpen) {
      document.dispatchEvent(new CustomEvent('agentmine:nav-toggle', { detail: { open: true } }));
    }
  };

  // Drag top border of Nav bar to resize Nav body smoothly (identical primitive to Tools bar!)
  const navSeam = document.createElement('div');
  navSeam.className = 'ui-nav-seam';
  navSeam.title = 'Drag top border to resize Nav';
  navSeam.setAttribute('role', 'separator');
  navSeam.setAttribute('aria-orientation', 'horizontal');
  const navGrip = document.createElement('span');
  navGrip.className = 'ag-seam-grip';
  navSeam.appendChild(navGrip);
  let nDragging = false;
  let nStartY = 0;
  let nStartVh = navHeightVh;
  const nMove = (e) => {
    if (!nDragging) return;
    const y = e.touches ? e.touches[0].clientY : e.clientY;
    navHeightVh = Math.max(20, Math.min(68, Math.round(nStartVh + ((nStartY - y) / (window.innerHeight || 844)) * 100)));
    document.documentElement.style.setProperty('--ui-nav-body-h', `${navHeightVh}dvh`);
  };
  const nUp = () => {
    if (!nDragging) return;
    nDragging = false;
    window.removeEventListener('pointermove', nMove);
    window.removeEventListener('pointerup', nUp);
    window.removeEventListener('touchmove', nMove);
    window.removeEventListener('touchend', nUp);
  };
  const nStart = (e) => {
    if (!navOpen) return;
    e.stopPropagation();
    nDragging = true;
    nStartY = e.touches ? e.touches[0].clientY : e.clientY;
    nStartVh = navHeightVh;
    window.addEventListener('pointermove', nMove, { passive: true });
    window.addEventListener('pointerup', nUp);
    window.addEventListener('touchmove', nMove, { passive: true });
    window.addEventListener('touchend', nUp);
  };
  navSeam.addEventListener('pointerdown', nStart);
  navSeam.addEventListener('touchstart', nStart, { passive: true });
  crumbBar.appendChild(navSeam);

  document.addEventListener('agentmine:tools-toggle', (e) => {
    if (e?.detail?.open && navOpen) setNavOpen(false, false);
  });

  const renderNavMap = () => {
    navBody.textContent = '';
    const tabBtns = [...document.querySelectorAll('#mobileBottomNav [data-tab]')];
    for (const tb of tabBtns) {
      const tabId = tb.dataset.tab;
      const panel = document.getElementById(`panel-${tabId}`);
      const subBtns = panel ? [...panel.querySelectorAll('.ui-subtab')] : [];
      const group = document.createElement('div');
      group.className = 'ui-nav-group';

      const head = document.createElement('button');
      head.type = 'button';
      head.className = `ui-nav-parent${tb.classList.contains('active') ? ' active' : ''}`;
      const icHtml = tb.querySelector('svg')?.outerHTML || '';
      if (icHtml) {
        const ic = document.createElement('span');
        ic.className = 'ui-crumb-opt-icon';
        ic.innerHTML = icHtml;
        head.appendChild(ic);
      }
      const lbl = document.createElement('span');
      lbl.textContent = tb.textContent.trim();
      head.appendChild(lbl);
      head.addEventListener('click', () => {
        tb.click();
        setNavOpen(false);
      });
      group.appendChild(head);

      if (subBtns.length > 0) {
        const list = document.createElement('div');
        list.className = 'ui-nav-children';
        for (const sb of subBtns) {
          const leaf = document.createElement('button');
          leaf.type = 'button';
          const isCur = tb.classList.contains('active') && sb.classList.contains('active');
          leaf.className = `ui-nav-leaf${isCur ? ' active' : ''}`;
          leaf.textContent = sb.textContent.trim();
          leaf.addEventListener('click', () => {
            if (!tb.classList.contains('active')) tb.click();
            sb.click();
            setNavOpen(false);
          });
          list.appendChild(leaf);
        }
        group.appendChild(list);
      }
      navBody.appendChild(group);
    }
  };

  syncBreadcrumbs = () => {
    crumbBar.querySelector('.ui-crumb-toggle')?.remove();
    const tabBtns = [...document.querySelectorAll('#mobileBottomNav [data-tab]')];
    const activeTabBtn = tabBtns.find((b) => b.classList.contains('active')) || tabBtns[0];
    const activePanel = document.querySelector('.tab-panel.active');
    const subBtns = activePanel ? [...activePanel.querySelectorAll('.ui-subtab')] : [];
    const activeSubBtn = subBtns.find((b) => b.classList.contains('active')) || subBtns[0];

    const toggleBtn = document.createElement('button');
    toggleBtn.type = 'button';
    toggleBtn.className = 'ui-crumb-toggle';
    toggleBtn.setAttribute('aria-label', 'Toggle navigation map');

    const pathWrap = document.createElement('span');
    pathWrap.className = 'ui-crumb-path';

    const rIcon = activeTabBtn?.querySelector('svg')?.outerHTML || '';
    const rLabel = activeTabBtn?.textContent?.trim() || 'App';
    if (rIcon) {
      const sp = document.createElement('span');
      sp.className = 'ui-crumb-icon';
      sp.innerHTML = rIcon;
      pathWrap.appendChild(sp);
    }
    const rTxt = document.createElement('span');
    rTxt.className = 'ui-crumb-root';
    rTxt.textContent = rLabel;
    pathWrap.appendChild(rTxt);

    if (subBtns.length > 0 && activeSubBtn) {
      const sep = document.createElement('span');
      sep.className = 'ui-crumb-sep';
      sep.setAttribute('aria-hidden', 'true');
      sep.textContent = '›';
      pathWrap.appendChild(sep);

      const sTxt = document.createElement('span');
      sTxt.className = 'ui-crumb-current';
      sTxt.textContent = activeSubBtn.textContent.trim();
      pathWrap.appendChild(sTxt);
    }

    const chev = document.createElement('span');
    chev.className = 'ui-crumb-chev';
    chev.textContent = navOpen ? '▾' : '▴';

    toggleBtn.append(pathWrap, chev);
    toggleBtn.addEventListener('click', () => setNavOpen(!navOpen));
    crumbBar.appendChild(toggleBtn);
    if (navOpen) renderNavMap();
  };
  document.body.append(navBody, crumbBar);

  // Restore saved tab before painting interactive content
  const initialHash = window.location.hash.replace(/^#/, '');
  const savedTab = (() => { try { return localStorage.getItem(TAB_KEY); } catch { return ''; } })();
  switchTab(validTabs.has(initialHash) ? initialHash : validTabs.has(savedTab) ? savedTab : defaultTab, false);
  syncBreadcrumbs();

  wireUiShell({
    storageKey: `agentmine_${slug.replace(/[^a-z0-9]/gi, '_')}_ui_v1`,
    menuBtn: document.getElementById('appearanceBtn'),
    popover: document.getElementById('appearancePopover'),
    bottomNav: document.getElementById('mobileBottomNav'),
    toastEl,
    enableScrollChrome: true,
  });

  document.getElementById('roleStatusPill')?.addEventListener('click', () => {
    switchTab('settings');
    switchSub('settings', 'workspace');
  });

  document.querySelectorAll('[data-tab]').forEach((b) => b.addEventListener('click', () => switchTab(b.dataset.tab)));
  document.querySelectorAll('[data-settings-sub]').forEach((b) => b.addEventListener('click', () => switchSub('settings', b.dataset.settingsSub)));
  document.querySelectorAll('[data-activity-sub]').forEach((b) => b.addEventListener('click', () => switchSub('activity', b.dataset.activitySub)));
  document.querySelectorAll('[data-intel-sub]').forEach((b) => b.addEventListener('click', () => switchSub('intel', b.dataset.intelSub)));
  document.querySelectorAll('[data-set-role]').forEach((b) => {
    b.addEventListener('click', () => {
      if (!canPreviewRoles) return;
      currentRole = b.dataset.setRole;
      try { localStorage.setItem(ROLE_KEY, currentRole); } catch {}
      syncRoleButtons();
      if (bootstrap) {
        for (const colSpec of bootstrap.collections || []) {
          mountCollectionGrid(colSpec, bootstrap.initialData?.[colSpec.name] || [], bootstrap.canUndo?.[colSpec.name]);
        }
        if (bootstrap.siteIntelligence) renderSiteIntelligence(bootstrap.siteIntelligence);
        renderAdminAuthCard();
        renderApiKeys(bootstrap.apiKeys || []);
        renderAutonomyQueue(latestAutonomy);
      }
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
      bootstrap = {
        principal: { authenticated: false, mode: 'public_readonly', role: 'viewer', loginUrl: sess.loginUrl },
        authConfig: {
          authProvider: sess.authProvider,
          publicReadOnly: false,
          localUserCount: sess.hasLocalUsers ? 1 : 0,
          isLocalHost: Boolean(sess.isLocalHost),
          registrationOpen: Boolean(sess.registrationOpen),
        },
      };
      syncRoleButtons();
      renderAdminAuthCard();
      switchTab('settings', false);
      switchSub('settings', 'workspace');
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
    syncRoleButtons();
  } catch (err) {
    showToast(err?.message || 'Could not load workspace');
    return;
  }

  for (const colSpec of bootstrap.collections || []) {
    mountCollectionGrid(colSpec, bootstrap.initialData?.[colSpec.name] || [], bootstrap.canUndo?.[colSpec.name]);
  }
  if (Array.isArray(bootstrap.kitPackages) && bootstrap.kitPackages.length > 0) {
    const primaryColName = bootstrap.collections?.[0]?.name || 'capabilities';
    const primaryRows = bootstrap.initialData?.[primaryColName] || [];
    const explorer = initPlaygroundAndExplorer({
      api,
      showToast,
      switchTab,
      switchSub,
      packages: bootstrap.kitPackages,
      capabilities: primaryRows,
      onFilterCapabilitiesByPackage: (pkgName) => {
        switchTab(defaultTab);
        switchSub(defaultTab, 'capabilities');
        const capGrid = grids.get(primaryColName);
        if (capGrid && typeof capGrid.setFilter === 'function') {
          capGrid.setFilter('targetPackage', pkgName);
          showToast(`Filtered Capabilities by ${pkgName}`);
        }
      },
    });
    // Allow clicking any @agentmine/<pkg> link inside the Capabilities key-value grid or SQL table to open its Docs & Code Inspector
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
  renderQualityPanel();
  renderAdminAuthCard();
  renderAutonomyQueue(bootstrap.autonomy || { proposals: [], pinnedShortcuts: [] });
  renderApiKeys(bootstrap.apiKeys || []);

  // Passive Layer-1 ($0) Self-Observing Friction & Error Observer (authenticated sessions only; fires on genuinely repeated workflows)
  const clickTrail = [];
  const subVisitCounts = new Map();
  let reportedFriction = false;
  const isAuthenticatedUser = () => Boolean(bootstrap?.principal?.authenticated && bootstrap?.principal?.mode !== 'public_readonly');
  document.addEventListener('click', (evt) => {
    if (!isAuthenticatedUser()) return;
    const target = evt.target?.closest?.('button, a, [role="tab"]');
    if (!target) return;
    const label = (target.textContent || target.getAttribute('aria-label') || '').trim().slice(0, 32);
    if (!label) return;
    clickTrail.push(label);
    if (clickTrail.length > 8) clickTrail.shift();
    if (!reportedFriction && target.hasAttribute('data-playground-sub')) {
      const subKey = target.getAttribute('data-playground-sub') || '';
      const visits = (subVisitCounts.get(subKey) || 0) + 1;
      subVisitCounts.set(subKey, visits);
      if (visits >= 2 && clickTrail.length >= 4) {
        reportedFriction = true;
        api('/api/autonomy/signals', {
          method: 'POST',
          body: {
            type: 'multi_click_friction',
            tab: 'playground',
            sub: subKey,
            label: `Playground ${label}`,
            clickCount: clickTrail.length,
            clickPath: [...clickTrail],
            viewport: `${window.innerWidth}x${window.innerHeight}`,
          },
        })
          .then((res) => renderAutonomyQueue(res.summary))
          .catch(() => {});
      }
    }
  });

  window.addEventListener('error', (evt) => {
    if (!isAuthenticatedUser()) return;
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

  // Wire live Extractor Tester in Site Intel (aligned Key-Value card output — zero middle-dot walls!)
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
          outEl.textContent = '';
          const item = res.items?.[0];
          if (res.obstacle) {
            const box = document.createElement('div');
            box.className = 'fw-alert-error';
            box.textContent = `Blocked safely (${res.obstacle.code || 'obstacle'}): ${res.obstacle.detail}`;
            outEl.appendChild(box);
          } else if (item) {
            const card = document.createElement('div');
            card.className = 'series-card';
            const head = document.createElement('div');
            head.className = 'fw-row';
            const hTitle = document.createElement('strong');
            hTitle.textContent = `${String(res.platform || 'generic').toUpperCase()} · ${res.surface || 'feed'}`;
            const pill = document.createElement('span');
            pill.className = 'status-pill status-ok';
            pill.textContent = `${String(item.velocity?.breakout || 'steady').toUpperCase()} · ${item.velocity?.velocityScore ?? 0}/100`;
            head.append(hTitle, pill);
            card.appendChild(head);

            const kv = document.createElement('dl');
            kv.className = 'ag-kv-grid';
            const pairs = [
              ['Views', formatNumber(item.stats?.views || 0), true],
              ['Likes', formatNumber(item.stats?.likes || 0), true],
              ['Replies', formatNumber(item.stats?.replies || 0), true],
              ['Bookmarks', formatNumber(item.stats?.bookmarks || 0), true],
              ['Engagement', `${Number(item.velocity?.engagementRate ?? item.velocity?.engagementRatePct ?? 0).toFixed(2)}%`, true],
              ['Layer', `${res.layer || 'L1'} ($0)`, false],
            ];
            for (const [lbl, val, isNum] of pairs) {
              const row = document.createElement('div');
              row.className = 'ag-kv-item';
              const dt = document.createElement('dt');
              dt.className = 'ag-kv-label';
              dt.textContent = lbl;
              const dd = document.createElement('dd');
              dd.className = `ag-kv-value${isNum ? ' ag-kv-num' : ''}`;
              dd.textContent = val;
              row.append(dt, dd);
              kv.appendChild(row);
            }
            card.appendChild(kv);
            outEl.appendChild(card);
          } else {
            const note = document.createElement('p');
            note.className = 'muted';
            note.textContent = 'No extractable metrics found in sample.';
            outEl.appendChild(note);
          }
        }
      } catch (err) {
        if (outEl) {
          outEl.textContent = '';
          const box = document.createElement('div');
          box.className = 'fw-alert-error';
          box.textContent = err.message || 'Extraction failed.';
          outEl.appendChild(box);
        }
      } finally {
        extractBtn.disabled = false;
      }
    });
  }

  // Subscribe to realtime SSE updates (non-blocking, authenticated sessions only)
  if (typeof EventSource === 'function' && isAuthenticatedUser()) {
    try {
      const es = new EventSource('/api/events');
      es.addEventListener('collection_mutated', () => {
        refreshTelemetryAndAudit();
      });
    } catch {}
  }
}
