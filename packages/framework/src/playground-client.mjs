/**
 * @agentmine/framework/playground-client — Interactive Package Inspector & Live 5-Lab Playground
 *
 * Strictly honors Founder Principles:
 *  - Mobile-first (`390x844`, 0px horizontal overflow, bottom thumb-zone sub-tabs)
 *  - Zero raw JSON dumps (structured metric tiles, emotion bars, live SVGs, code blocks)
 *  - Zero UI emojis (monochrome SVGs only)
 *  - Fixed-slot 2-zone card actions
 *  - Instant transitions (<= 250ms) & theme/skin CSS variable compliance across all 6 skins x 2 themes
 */

import { createDataGrid } from '/kit/data-grid/index.mjs';

function el(tag, className = '', text = null) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== null && text !== undefined) node.textContent = String(text);
  return node;
}

async function copyText(text, showToast) {
  try {
    await navigator.clipboard.writeText(String(text || ''));
    showToast('Copied to clipboard');
  } catch {
    showToast('Select text to copy');
  }
}

const DEMO_APP_LAB_MAP = Object.freeze({
  'Content Lab': { tab: 'playground', sub: 'content', lab: 'content' },
  'Charts Lab': { tab: 'playground', sub: 'charts', lab: 'charts' },
  'Router & DAG Lab': { tab: 'playground', sub: 'router', lab: 'router' },
  'Security Lab': { tab: 'playground', sub: 'security', lab: 'security' },
  'MCP & App Lab': { tab: 'playground', sub: 'mcp', lab: 'mcp' },
  'Site Intel Lab': { tab: 'intel', sub: 'tester', lab: '' },
  'Autonomy Queue': { tab: 'activity', sub: 'autonomy', lab: '' },
});

export function initPlaygroundAndExplorer({
  api,
  showToast,
  switchTab,
  switchSub,
  packages = [],
  capabilities = [],
  onFilterCapabilitiesByPackage = null,
}) {
  const capsByPkg = new Map();
  for (const cap of capabilities) {
    const key = String(cap.targetPackage || '').trim().toLowerCase();
    if (!key) continue;
    if (!capsByPkg.has(key)) capsByPkg.set(key, []);
    capsByPkg.get(key).push(cap);
  }

  const enrichedPackages = packages.map((p) => {
    const mappedCaps = capsByPkg.get(String(p.name || '').toLowerCase()) || [];
    const demoApps = Array.isArray(p.demoApps) ? p.demoApps : [];
    return {
      ...p,
      demoApps,
      capabilityCount: mappedCaps.length,
      mappedCapabilities: mappedCaps,
    };
  });

  const pkgMap = new Map(enrichedPackages.map((p) => [p.id, p]));
  const modal = document.getElementById('pkgInspectorModal');
  const modalBody = document.getElementById('pkgInspectorBody');
  const modalTitle = document.getElementById('pkgInspectorTitle');
  const modalClose = document.getElementById('pkgInspectorClose');

  function closeInspector() {
    if (modal) modal.classList.add('hidden');
  }

  if (modalClose) modalClose.addEventListener('click', closeInspector);
  if (modal) {
    modal.addEventListener('click', (e) => {
      if (e.target === modal) closeInspector();
    });
  }
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && modal && !modal.classList.contains('hidden')) {
      e.preventDefault();
      closeInspector();
    }
  });

  function jumpToDemoApp(demoAppOrLab) {
    closeInspector();
    const mapped = DEMO_APP_LAB_MAP[demoAppOrLab];
    if (mapped) {
      switchTab(mapped.tab);
      if (mapped.sub) switchSub(mapped.tab, mapped.sub);
      if (mapped.lab) runLab(mapped.lab);
      return;
    }
    if (demoAppOrLab === 'intel') {
      switchTab('intel');
      switchSub('intel', 'tester');
      return;
    }
    if (demoAppOrLab === 'autonomy') {
      switchTab('activity');
      switchSub('activity', 'autonomy');
      return;
    }
    const targetLab = ['content', 'charts', 'router', 'security', 'mcp'].includes(demoAppOrLab) ? demoAppOrLab : 'content';
    switchTab('playground');
    switchSub('playground', targetLab);
    runLab(targetLab);
  }

  function openPackageInspector(pkgIdOrName) {
    const clean = String(pkgIdOrName || '').replace(/^@agentmine\//, '').trim().toLowerCase();
    const pkg = pkgMap.get(clean) || enrichedPackages.find((p) => p.name.toLowerCase() === String(pkgIdOrName || '').toLowerCase());
    if (!pkg || !modal || !modalBody || !modalTitle) {
      showToast('Package details unavailable');
      return;
    }

    modalTitle.textContent = pkg.name;
    modalBody.textContent = '';

    const desc = el('p', 'muted', pkg.description || 'Zero-dependency Layer-1 package.');
    modalBody.appendChild(desc);

    const kpis = el('div', 'kpi-strip');
    for (const [lbl, val] of [
      ['Capabilities', `${pkg.capabilityCount} mapped`],
      ['Source', `${pkg.sourceLoc} LOC`],
      ['Tests', `${pkg.testCount} passing`],
      ['Exports', `${pkg.exportCount} ${pkg.exportCount === 1 ? 'API' : 'APIs'}`],
    ]) {
      const tile = el('div', 'kpi-tile');
      tile.append(el('span', 'kpi-label', lbl), el('span', 'kpi-value', val));
      kpis.appendChild(tile);
    }
    modalBody.appendChild(kpis);

    // M:N Live Demo Apps using this package
    const demoBox = el('div', 'fw-stack');
    demoBox.appendChild(el('h3', '', `Live Demo Apps (${pkg.demoApps.length})`));
    if (pkg.demoApps.length > 0) {
      const chipList = el('div', 'fw-chip-list');
      for (const appName of pkg.demoApps) {
        const chip = el('button', 'fw-rel-chip', `Open ${appName}`);
        chip.type = 'button';
        chip.addEventListener('click', () => jumpToDemoApp(appName));
        chipList.appendChild(chip);
      }
      demoBox.appendChild(chipList);
    } else {
      demoBox.appendChild(el('p', 'muted', 'CLI / runtime library package — inspect and copy the verified runnable example below.'));
    }
    modalBody.appendChild(demoBox);

    // 1:N Mapped Capabilities with 1-tap filter jump into Capabilities catalog
    const capBox = el('div', 'fw-stack');
    const capHead = el('div', 'fw-row');
    capHead.appendChild(el('h3', '', `Mapped Capabilities (${pkg.mappedCapabilities.length})`));
    if (pkg.mappedCapabilities.length > 0 && typeof onFilterCapabilitiesByPackage === 'function') {
      const filterCapBtn = el('button', 'fw-btn', `Filter in Capabilities (${pkg.mappedCapabilities.length})`);
      filterCapBtn.type = 'button';
      filterCapBtn.setAttribute('data-filter-caps-by-pkg', pkg.name);
      filterCapBtn.addEventListener('click', () => {
        closeInspector();
        onFilterCapabilitiesByPackage(pkg.name);
      });
      capHead.appendChild(filterCapBtn);
    }
    capBox.appendChild(capHead);
    if (pkg.mappedCapabilities.length > 0) {
      for (const cap of pkg.mappedCapabilities.slice(0, 5)) {
        const row = el('div', 'row-item');
        row.append(
          el('span', '', cap.title),
          el('span', 'status-pill status-neutral', cap.layer || 'L1')
        );
        capBox.appendChild(row);
      }
      if (pkg.mappedCapabilities.length > 5) {
        const det = el('details', 'fw-details');
        det.appendChild(el('summary', '', `View all ${pkg.mappedCapabilities.length} capabilities`));
        const list = el('div', 'fw-stack');
        list.style.marginTop = '8px';
        for (const cap of pkg.mappedCapabilities) {
          list.appendChild(el('span', 'muted', `• ${cap.title} (${cap.layer || 'L1'})`));
        }
        det.appendChild(list);
        capBox.appendChild(det);
      }
    } else {
      capBox.appendChild(el('p', 'muted', 'No catalog capabilities mapped yet.'));
    }
    modalBody.appendChild(capBox);

    // Exported API list (clean structured comma-separated monospace list — zero pill-soup or middle-dot walls)
    const apiBox = el('div', 'fw-stack');
    apiBox.appendChild(el('h3', '', 'Exported API'));
    const previewApis = pkg.exports.slice(0, 8);
    const apiLine = el('p', 'muted fw-mono-wrap', previewApis.join(', ') || 'Default export');
    apiBox.appendChild(apiLine);
    if (pkg.exports.length > 8) {
      const det = el('details', 'fw-details');
      det.appendChild(el('summary', '', `View all ${pkg.exports.length} exports`));
      det.appendChild(el('p', 'muted fw-mono-wrap', pkg.exports.join(', ')));
      apiBox.appendChild(det);
    }
    modalBody.appendChild(apiBox);

    // Verified Runnable Code Example
    const codeHead = el('div', 'fw-row');
    codeHead.appendChild(el('h3', '', 'Runnable Code Example'));
    const copyBtn = el('button', 'fw-btn', 'Copy Code');
    copyBtn.type = 'button';
    copyBtn.addEventListener('click', () => copyText(pkg.exampleCode, showToast));
    codeHead.appendChild(copyBtn);
    modalBody.appendChild(codeHead);

    const pre = el('pre', 'fw-code-block');
    pre.appendChild(el('code', '', pkg.exampleCode || '// Example not found'));
    modalBody.appendChild(pre);

    const cmdRow = el('div', 'row-item');
    cmdRow.append(el('span', 'muted fw-mono-wrap', pkg.runCommand));
    const copyCmdBtn = el('button', 'fw-btn', 'Copy CLI');
    copyCmdBtn.type = 'button';
    copyCmdBtn.addEventListener('click', () => copyText(pkg.runCommand, showToast));
    cmdRow.appendChild(copyCmdBtn);
    modalBody.appendChild(cmdRow);

    if (pkg.demoApps.length > 0) {
      const footer = el('div', 'fw-row-start');
      const tryBtn = el('button', 'fw-btn fw-btn-primary', `Try in ${pkg.demoApps[0]}`);
      tryBtn.type = 'button';
      tryBtn.addEventListener('click', () => jumpToDemoApp(pkg.demoApps[0]));
      footer.appendChild(tryBtn);
      modalBody.appendChild(footer);
    }

    modal.classList.remove('hidden');
  }

  // Mount the live 23-Package Explorer DataGrid on Catalog -> Packages sub-tab
  const pkgGridHost = document.getElementById('packagesExplorerGrid');
  if (pkgGridHost && enrichedPackages.length > 0) {
    const categoryOrder = [
      'Core & Server',
      'Data & UI',
      'Auth & Security',
      '3-Layer AI & Autonomy',
      'Browser & Site Intel',
      'Content & Media',
      'QA & Edge',
    ];
    const presentCategories = categoryOrder.filter((c) => enrichedPackages.some((p) => p.category === c));
    for (const p of enrichedPackages) {
      if (!presentCategories.includes(p.category)) presentCategories.push(p.category);
    }
    const runtimeOptions = [...new Set(enrichedPackages.map((p) => p.runtime || 'Node'))].sort();
    const demoAppOptions = [...new Set(enrichedPackages.flatMap((p) => p.demoApps || []))].sort();

    const quickFilters = [
      { key: 'category', value: '', label: `All (${enrichedPackages.length})` },
      ...presentCategories.map((cat) => ({
        key: 'category',
        value: cat,
        label: `${cat} (${enrichedPackages.filter((p) => p.category === cat).length})`,
      })),
    ];

    createDataGrid(pkgGridHost, {
      rows: enrichedPackages,
      getRowId: (r) => r.id,
      pageSizes: [6, 12, 25],
      defaultPageSize: 6,
      defaultSorts: [{ key: 'capabilityCount', dir: 'desc' }],
      searchPlaceholder: 'Search 23 packages, APIs, demos, capabilities...',
      exportPrefix: 'agentmine-packages',
      quickFilters,
      columns: [
        { key: 'name', label: 'Package', type: 'text' },
        { key: 'category', label: 'Category', type: 'enum', options: presentCategories, groupable: true },
        { key: 'runtime', label: 'Runtime', type: 'enum', options: runtimeOptions, groupable: true },
        { key: 'demoApps', label: 'Demo Apps', type: 'enum', options: demoAppOptions, groupable: true, multiValue: true, wide: true },
        { key: 'capabilityCount', label: 'Capabilities', type: 'number' },
        { key: 'testCount', label: 'Tests', type: 'number' },
        { key: 'exportCount', label: 'Exports', type: 'number' },
      ],
      renderRow: (pkg, ctx = {}) => {
        const vis = ctx.visibleCols instanceof Set ? ctx.visibleCols : null;
        const card = el('div', 'series-card');
        card.setAttribute('data-package-card', pkg.id);

        const head = el('div', 'fw-row');
        head.append(
          el('strong', '', pkg.name),
          el('span', 'status-pill status-ok', `${pkg.testCount} tests`)
        );
        card.appendChild(head);

        card.appendChild(el('p', 'muted', pkg.description));

        if (pkg.importSnippet) {
          card.appendChild(el('div', 'fw-import-line', pkg.importSnippet));
        }

        const kv = el('dl', 'ag-kv-grid');
        const fields = [
          ['category', 'Category', pkg.category, false, false],
          ['runtime', 'Runtime', pkg.runtime || 'Node', false, false],
          ['capabilityCount', 'Capabilities', `${pkg.capabilityCount} mapped`, true, false],
          ['exportCount', 'Exports', `${pkg.exportCount} ${pkg.exportCount === 1 ? 'API' : 'APIs'}`, true, false],
          ['demoApps', 'Demo Apps', pkg.demoApps.length > 0 ? pkg.demoApps.join(', ') : 'CLI / Code Example', false, true],
        ];
        for (const [colKey, kLabel, kVal, isNum, isWide] of fields) {
          if (vis && !vis.has(colKey)) continue;
          const item = el('div', `ag-kv-item${isWide ? ' ag-kv-wide' : ''}`);
          item.append(
            el('dt', 'ag-kv-label', kLabel),
            el('dd', `ag-kv-value${isNum ? ' ag-kv-num' : ''}`, kVal)
          );
          kv.appendChild(item);
        }
        if (kv.childNodes.length > 0) card.appendChild(kv);

        // Fixed-slot 2-zone card actions (only show Try Live when package actually powers a live demo!)
        const actions = el('div', 'ag-row-actions');
        const safeZone = el('div', 'ag-row-actions-safe');

        const docsBtn = el('button', 'ag-btn ag-btn-primary', 'Docs & Code');
        docsBtn.type = 'button';
        docsBtn.setAttribute('data-open-pkg', pkg.id);
        docsBtn.addEventListener('click', () => openPackageInspector(pkg.id));
        safeZone.appendChild(docsBtn);

        if (pkg.demoApps.length > 0) {
          const playBtn = el('button', 'ag-btn', `Try in ${pkg.demoApps[0]}`);
          playBtn.type = 'button';
          playBtn.setAttribute('data-try-pkg', pkg.id);
          playBtn.addEventListener('click', () => jumpToDemoApp(pkg.demoApps[0]));
          safeZone.appendChild(playBtn);
        }

        actions.appendChild(safeZone);
        card.appendChild(actions);
        return card;
      },
    });
  }

  // ===== Live 5-Lab Interactive Playground =====
  const ranLabs = new Set();
  let activeChartType = 'sparkline';
  let activeRouterScenario = 'distill';
  let activeRecipeTemplate = 'crm';

  async function runContentLab() {
    const out = document.getElementById('pgContentOutput');
    if (!out) return;
    const kind = document.getElementById('pgContentKind')?.value || 'x_post';
    const hook = document.getElementById('pgContentHook')?.value || '';
    const body = document.getElementById('pgContentBody')?.value || '';
    out.textContent = 'Running Layer-1 content gates...';
    try {
      const res = await api('/api/playground/run', {
        method: 'POST',
        body: { lab: 'content', kind, hook, body },
      });
      out.textContent = '';

      const kpis = el('div', 'kpi-strip');
      for (const [l, v, s] of [
        ['Quality Score', `${res.quality.score}/100`, res.quality.ok ? 'Passed L1 gate' : `${res.quality.flags.length} issue(s)`],
        ['Dominant Tone', res.quality.dominantEmotion, `${res.quality.emotions[res.quality.dominantEmotion]}% weight`],
        ['Taste Fit', `${res.taste.score}/100`, 'Creator alignment'],
        ['Context Health', `${res.context.healthScore}/100`, `${res.context.draftTokens} draft tokens · ${res.context.recommendation}`],
      ]) {
        const t = el('div', 'kpi-tile');
        t.append(el('span', 'kpi-label', l), el('span', 'kpi-value', v), el('span', 'kpi-sub', s));
        kpis.appendChild(t);
      }
      out.appendChild(kpis);

      // 6-axis emotion bar visual
      const barsWrap = el('div', 'fw-stack');
      barsWrap.appendChild(el('h3', '', '6-Axis Emotion Vector ($0 Deterministic)'));
      for (const [k, pct] of Object.entries(res.quality.emotions || {})) {
        const row = el('div', 'pg-bar-row');
        row.appendChild(el('span', 'pg-bar-label', k));
        const track = el('div', 'pg-bar-track');
        const fill = el('div', 'pg-bar-fill');
        fill.style.width = `${Math.max(2, Math.min(100, Number(pct) || 0))}%`;
        track.appendChild(fill);
        row.append(track, el('span', 'pg-bar-val', `${pct}%`));
        barsWrap.appendChild(row);
      }
      out.appendChild(barsWrap);

      // Flags / strengths list
      const notes = el('div', 'fw-stack');
      for (const f of res.quality.flags || []) {
        const r = el('div', 'row-item');
        r.append(el('span', '', f), el('span', 'status-pill status-danger', 'Flag'));
        notes.appendChild(r);
      }
      for (const s of res.quality.strengths || []) {
        const r = el('div', 'row-item');
        r.append(el('span', '', s), el('span', 'status-pill status-ok', 'Pass'));
        notes.appendChild(r);
      }
      out.appendChild(notes);
    } catch (err) {
      out.textContent = '';
      out.appendChild(el('div', 'fw-alert-error', err.message || 'Enter at least 2 comma-separated numbers.'));
    }
  }

  async function runChartsLab() {
    const out = document.getElementById('pgChartsOutput');
    if (!out) return;
    const values = document.getElementById('pgChartValues')?.value || '14, 22, 19, 34, 48, 62, 85';
    out.textContent = 'Rendering SVG...';
    try {
      const res = await api('/api/playground/run', {
        method: 'POST',
        body: { lab: 'charts', chartType: activeChartType, values, showOption: true },
      });
      out.textContent = '';

      const stage = el('div', 'pg-svg-stage');
      stage.innerHTML = res.svg;
      out.appendChild(stage);

      const meta = el('div', 'kpi-strip');
      for (const [l, v] of [
        ['Points', String(res.pointCount)],
        ['Min / Max', `${res.min} / ${res.max}`],
        ['Render Time', `${res.latencyMs} ms`],
        ['Cost', '$0 (SVG)'],
      ]) {
        const t = el('div', 'kpi-tile');
        t.append(el('span', 'kpi-label', l), el('span', 'kpi-value', v));
        meta.appendChild(t);
      }
      out.appendChild(meta);

      const codeHead = el('div', 'fw-row');
      codeHead.appendChild(el('h3', '', 'Copyable Code'));
      const copyBtn = el('button', 'fw-btn', 'Copy Snippet');
      copyBtn.type = 'button';
      copyBtn.addEventListener('click', () => copyText(res.snippet, showToast));
      codeHead.appendChild(copyBtn);
      out.appendChild(codeHead);

      const pre = el('pre', 'fw-code-block');
      pre.appendChild(el('code', '', res.snippet));
      out.appendChild(pre);
    } catch (err) {
      out.textContent = '';
      out.appendChild(el('div', 'fw-alert-error', err.message || 'Enter at least 2 comma-separated numbers.'));
    }
  }

  async function runRouterLab() {
    const out = document.getElementById('pgRouterOutput');
    if (!out) return;
    const concurrency = Number(document.getElementById('pgDagConcurrency')?.value || 2);
    out.textContent = 'Running 3-Layer Router & Parallel DAG...';
    try {
      const res = await api('/api/playground/run', {
        method: 'POST',
        body: { lab: 'router', scenario: activeRouterScenario, concurrency },
      });
      out.textContent = '';

      const kpis = el('div', 'kpi-strip');
      const totalSteps = Object.keys(res.dag.stepStates || {}).length;
      const doneSteps = Object.values(res.dag.stepStates || {}).filter((s) => s.status === 'done').length;
      for (const [l, v, s] of [
        ['L1 $0 Share', `${res.routerMetrics.zeroCostRatioPct}%`, `${res.routerMetrics.distilledHits} distilled hit(s)`],
        ['DAG Duration', `${res.dag.durationMs} ms`, `Peak ${res.dag.peakConcurrency} parallel`],
        ['DAG Stages', `${doneSteps}/${totalSteps}`, '0 failed · atomic checkpoints'],
        ['Best Value L3', res.topModels[0]?.id || 'n/a', `Value score ${res.topModels[0]?.valueScore || 0}`],
      ]) {
        const t = el('div', 'kpi-tile');
        t.append(el('span', 'kpi-label', l), el('span', 'kpi-value', v), el('span', 'kpi-sub', s));
        kpis.appendChild(t);
      }
      out.appendChild(kpis);

      const traceBox = el('div', 'fw-stack');
      traceBox.appendChild(el('h3', '', '3-Layer Decision Trace'));
      for (const item of res.trace || []) {
        const row = el('div', 'row-item');
        const left = el('div', 'fw-stack');
        left.style.gap = '2px';
        left.append(el('strong', '', item.step), el('span', 'muted', item.detail));
        const pillCls = item.layer === 'BLOCKED' ? 'status-danger' : item.layer.startsWith('L1') ? 'status-ok' : 'status-warn';
        row.append(left, el('span', `status-pill ${pillCls}`, item.layer));
        traceBox.appendChild(row);
      }
      out.appendChild(traceBox);

      const dagBox = el('div', 'fw-stack');
      dagBox.appendChild(el('h3', '', `DAG Pipeline Order: ${res.dag.order.join(' -> ')}`));
      for (const [id, st] of Object.entries(res.dag.stepStates || {})) {
        const row = el('div', 'row-item');
        row.append(el('strong', '', id), el('span', 'status-pill status-ok', `${st.status} · ${st.durationMs}ms`));
        dagBox.appendChild(row);
      }
      out.appendChild(dagBox);
    } catch (err) {
      out.textContent = '';
      out.appendChild(el('div', 'fw-alert-error', err.message || 'Enter at least 2 comma-separated numbers.'));
    }
  }

  async function runSecurityLab() {
    const out = document.getElementById('pgSecurityOutput');
    if (!out) return;
    const targetUrl = document.getElementById('pgSecUrl')?.value || 'https://checkout.stripe.com/pay/cs_123';
    const targetAction = document.getElementById('pgSecAction')?.value || 'Pay Now';
    out.textContent = 'Running cryptographic & policy checks...';
    try {
      const res = await api('/api/playground/run', {
        method: 'POST',
        body: { lab: 'security', targetUrl, targetAction },
      });
      out.textContent = '';

      const kpis = el('div', 'kpi-strip');
      for (const [l, v, s] of [
        ['Live TOTP Code', res.totp.code, `Valid ${res.totp.remainingSec}s · RP ${res.totp.rpId}`],
        ['Replay Guard', res.totp.replayRejected ? 'Blocked' : 'Failed', 'RFC 6238 step monotonic'],
        ['AES-256-GCM', res.vault.crossOwnerAadBlocked ? 'AAD Locked' : 'Error', `Masked: ${res.vault.masked}`],
        ['Host Pinning', res.vault.wildcardEscalationBlocked ? 'Strict' : 'Warn', 'Wildcard widening blocked'],
      ]) {
        const t = el('div', 'kpi-tile');
        t.append(el('span', 'kpi-label', l), el('span', 'kpi-value', v), el('span', 'kpi-sub', s));
        kpis.appendChild(t);
      }
      out.appendChild(kpis);

      const policyList = el('div', 'fw-stack');
      policyList.appendChild(el('h3', '', 'Browser Safety Policy & Log Redaction'));
      const r1 = el('div', 'row-item');
      r1.append(
        el('span', '', res.browserPolicy.domainReason),
        el('span', `status-pill ${res.browserPolicy.domainAllowed ? 'status-ok' : 'status-danger'}`, res.browserPolicy.domainAllowed ? 'Allowed' : 'Blocked')
      );
      const r2 = el('div', 'row-item');
      r2.append(
        el('span', '', res.browserPolicy.actionReason),
        el('span', `status-pill ${res.browserPolicy.actionBlocked ? 'status-danger' : 'status-ok'}`, res.browserPolicy.actionBlocked ? 'Blocked' : 'Safe')
      );
      const r3 = el('div', 'row-item');
      r3.append(el('span', 'muted fw-mono-wrap', res.vault.redactedLog), el('span', 'status-pill status-ok', 'Redacted'));
      policyList.append(r1, r2, r3);
      out.appendChild(policyList);
    } catch (err) {
      out.textContent = '';
      out.appendChild(el('div', 'fw-alert-error', err.message || 'Enter at least 2 comma-separated numbers.'));
    }
  }

  async function runMcpLab() {
    const out = document.getElementById('pgMcpOutput');
    if (!out) return;
    const toolName = document.getElementById('pgMcpToolSelect')?.value || '';
    const appTitle = document.getElementById('pgRecipeTitle')?.value || 'Lead Pipeline';
    out.textContent = 'Invoking live MCP endpoint & compiling recipe...';
    try {
      const res = await api('/api/playground/run', {
        method: 'POST',
        body: { lab: 'mcp', toolName, template: activeRecipeTemplate, appTitle },
      });

      const selectEl = document.getElementById('pgMcpToolSelect');
      if (selectEl && selectEl.options.length === 0 && Array.isArray(res.tools)) {
        for (const t of res.tools) {
          const opt = document.createElement('option');
          opt.value = t.name;
          opt.textContent = t.name;
          opt.title = t.description || t.name;
          selectEl.appendChild(opt);
        }
      }

      out.textContent = '';
      if (res.mcpCallResult) {
        const mcpRow = el('div', 'row-item');
        const left = el('div', 'fw-stack');
        left.style.gap = '2px';
        left.append(el('strong', '', `POST /mcp -> ${res.mcpCallResult.toolName}`), el('span', 'muted', res.mcpCallResult.summary));
        mcpRow.append(left, el('span', `status-pill ${res.mcpCallResult.ok ? 'status-ok' : 'status-danger'}`, res.mcpCallResult.ok ? '200 OK' : 'Error'));
        out.appendChild(mcpRow);
      }

      const recipeHead = el('div', 'fw-row');
      recipeHead.appendChild(el('h3', '', `${res.recipe.title} (${res.recipe.serverLines} lines · ${res.recipe.fileCount} files)`));
      const copyCodeBtn = el('button', 'fw-btn', 'Copy Server Code');
      copyCodeBtn.type = 'button';
      copyCodeBtn.addEventListener('click', () => copyText(res.recipe.serverCode, showToast));
      recipeHead.appendChild(copyCodeBtn);
      out.appendChild(recipeHead);

      const cliRow = el('div', 'row-item');
      cliRow.append(el('span', 'muted fw-mono-wrap', res.recipe.cliCommand));
      const copyCli = el('button', 'fw-btn', 'Copy CLI');
      copyCli.type = 'button';
      copyCli.addEventListener('click', () => copyText(res.recipe.cliCommand, showToast));
      cliRow.appendChild(copyCli);
      out.appendChild(cliRow);

      const pre = el('pre', 'fw-code-block');
      pre.appendChild(el('code', '', res.recipe.serverCode));
      out.appendChild(pre);
    } catch (err) {
      out.textContent = '';
      out.appendChild(el('div', 'fw-alert-error', err.message || 'Enter at least 2 comma-separated numbers.'));
    }
  }

  function runLab(lab) {
    ranLabs.add(lab);
    if (lab === 'content') return runContentLab();
    if (lab === 'charts') return runChartsLab();
    if (lab === 'router') return runRouterLab();
    if (lab === 'security') return runSecurityLab();
    if (lab === 'mcp') return runMcpLab();
  }

  // Wire Playground sub-tabs & interactive controls
  document.querySelectorAll('[data-playground-sub]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const lab = btn.dataset.playgroundSub;
      switchSub('playground', lab);
      if (!ranLabs.has(lab)) runLab(lab);
    });
  });

  document.querySelectorAll('[data-catalog-sub]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const sub = btn.dataset.catalogSub;
      switchSub('catalog', sub);
      try {
        const u = new URL(location.href);
        u.searchParams.set('sub', sub);
        history.replaceState(null, '', u.pathname + u.search);
      } catch {}
    });
  });

  // Honor ?sub=<id> deep-link (e.g. /?sub=ideas from /map)
  try {
    const reqSub = new URLSearchParams(location.search).get('sub');
    if (reqSub && document.querySelector(`[data-catalog-sub="${CSS.escape(reqSub)}"]`)) {
      switchSub('catalog', reqSub);
    }
  } catch {}

  document.getElementById('pgRunContentBtn')?.addEventListener('click', runContentLab);
  document.getElementById('pgRunChartsBtn')?.addEventListener('click', runChartsLab);
  document.getElementById('pgRunRouterBtn')?.addEventListener('click', runRouterLab);
  document.getElementById('pgRunSecurityBtn')?.addEventListener('click', runSecurityLab);
  document.getElementById('pgRunMcpBtn')?.addEventListener('click', runMcpLab);

  // Content presets
  document.querySelectorAll('[data-content-preset]').forEach((b) => {
    b.addEventListener('click', () => {
      document.querySelectorAll('[data-content-preset]').forEach((x) => x.classList.toggle('active', x === b));
      const preset = b.dataset.contentPreset;
      const hookEl = document.getElementById('pgContentHook');
      const bodyEl = document.getElementById('pgContentBody');
      const kindEl = document.getElementById('pgContentKind');
      if (preset === 'clean') {
        if (kindEl) kindEl.value = 'x_post';
        if (hookEl) hookEl.value = 'Why rewrite auth, SQLite CRUD, and mobile skins for every app?';
        if (bodyEl) bodyEl.value = 'We extracted 23 zero-dependency Layer-1 packages with 103 passing tests so a new full-stack app ships in 55 lines of deterministic code.';
      } else if (preset === 'slop') {
        if (kindEl) kindEl.value = 'x_post';
        if (hookEl) hookEl.value = 'Unlock the future with this revolutionary game-changer!';
        if (bodyEl) bodyEl.value = "In today's fast-paced digital tapestry, let's delve into a paradigm shift that will supercharge your cutting-edge workflow! #ai #tech #saas #future #growth #hype";
      } else if (preset === 'short') {
        if (kindEl) kindEl.value = 'youtube_short';
        if (hookEl) hookEl.value = 'Most teams spend $2,000 a month on uncached LLM calls.';
        if (bodyEl) bodyEl.value = '[0:00-0:04]\nMost teams spend $2,000 a month on repeat LLM prompts that never needed a generative model.\nB-roll: live latency chart\nWhen you split your app into three layers, deterministic rules handle ninety percent of traffic at zero dollars. Non-autoregressive classifiers score edge cases in milliseconds. Generative models only run on genuinely novel creative work and distill rules back down.';
      }
      runContentLab();
    });
  });

  // Chart type selector
  document.querySelectorAll('[data-chart-type]').forEach((b) => {
    b.addEventListener('click', () => {
      activeChartType = b.dataset.chartType;
      document.querySelectorAll('[data-chart-type]').forEach((x) => x.classList.toggle('active', x === b));
      runChartsLab();
    });
  });

  // Router scenario selector
  document.querySelectorAll('[data-router-scenario]').forEach((b) => {
    b.addEventListener('click', () => {
      activeRouterScenario = b.dataset.routerScenario;
      document.querySelectorAll('[data-router-scenario]').forEach((x) => x.classList.toggle('active', x === b));
      runRouterLab();
    });
  });

  // Security URL presets
  document.querySelectorAll('[data-sec-preset]').forEach((b) => {
    b.addEventListener('click', () => {
      document.querySelectorAll('[data-sec-preset]').forEach((x) => x.classList.toggle('active', x === b));
      const urlEl = document.getElementById('pgSecUrl');
      const actEl = document.getElementById('pgSecAction');
      if (b.dataset.secPreset === 'stripe') {
        if (urlEl) urlEl.value = 'https://checkout.stripe.com/pay/cs_123';
        if (actEl) actEl.value = 'Pay Now';
      } else {
        if (urlEl) urlEl.value = 'https://x.com/i/bookmarks';
        if (actEl) actEl.value = 'Scroll Feed';
      }
      runSecurityLab();
    });
  });

  // Recipe template selector
  document.querySelectorAll('[data-recipe-template]').forEach((b) => {
    b.addEventListener('click', () => {
      activeRecipeTemplate = b.dataset.recipeTemplate;
      document.querySelectorAll('[data-recipe-template]').forEach((x) => x.classList.toggle('active', x === b));
      const titleEl = document.getElementById('pgRecipeTitle');
      if (titleEl) {
        titleEl.value = activeRecipeTemplate === 'crm' ? 'Lead Pipeline' : activeRecipeTemplate === 'queue' ? 'Content Queue' : 'Signal Tracker';
      }
      runMcpLab();
    });
  });

  // Auto-run default lab whenever Playground tab is clicked for the first time
  document.querySelectorAll('[data-tab="playground"]').forEach((b) => {
    b.addEventListener('click', () => {
      if (!ranLabs.has('content')) runLab('content');
    });
  });

  // If page loaded directly on #playground, auto-run immediately
  if (window.location.hash === '#playground') {
    runLab('content');
  }

  return { openPackageInspector, jumpToPlayground: jumpToDemoApp, runLab };
}
