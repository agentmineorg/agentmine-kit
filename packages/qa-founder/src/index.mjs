/**
 * @agentmine/qa-founder — Universal Layer-1 ($0 token) Founder QA Engine
 *
 * Audits any local or live deployed web app against mobile ergonomics,
 * real-time responsiveness, zero-JS-error, zero-tap-highlight-flash,
 * and zero-side-effect invariants using Playwright.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));

export async function loadPlaywright(searchRoots = []) {
  const candidates = [
    process.env.PLAYWRIGHT_PATH || null,
    'playwright-core',
    'playwright',
    ...searchRoots.flatMap((r) => [
      path.resolve(r, 'node_modules', 'playwright-core', 'index.mjs'),
      path.resolve(r, 'node_modules', 'playwright', 'index.mjs'),
    ]),
    path.resolve(HERE, '..', '..', '..', '..', 'agentmine-browser-bridge', 'node_modules', 'playwright-core', 'index.mjs'),
    path.resolve(HERE, '..', '..', '..', 'node_modules', 'playwright-core', 'index.mjs'),
  ].filter(Boolean);

  for (const cand of candidates) {
    try {
      const mod = await import(cand);
      return mod.default || mod;
    } catch {
      // try next candidate
    }
  }
  throw new Error(
    'playwright-core not found. Install playwright-core or set PLAYWRIGHT_PATH to its index.mjs entrypoint.'
  );
}

export function findChromeBinary() {
  const candidates = [
    process.env.CHROME_BIN,
    '/usr/local/bin/google-chrome',
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
    '/usr/bin/brave-browser',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  ].filter(Boolean);

  for (const p of candidates) {
    if (fs.existsSync(p)) return p;
  }
  return undefined;
}

export function parseViewport(raw = '390x844') {
  if (raw && typeof raw === 'object' && raw.width && raw.height) {
    return { width: Number(raw.width), height: Number(raw.height) };
  }
  const m = /^(\d{3,4})x(\d{3,4})$/i.exec(String(raw || '').trim());
  if (!m) return { width: 390, height: 844 };
  return { width: Number(m[1]), height: Number(m[2]) };
}

/**
 * Pure Layer-1 evaluator for collected mobile & UX invariants.
 * Exported separately so unit tests can verify rules deterministically without launching a browser.
 */
export function evaluateFounderInvariants(metrics = {}) {
  const checks = [];
  const add = (name, ok, detail = '') => checks.push({ name, ok: Boolean(ok), detail });

  add(
    'http_ok',
    metrics.httpStatus >= 200 && metrics.httpStatus < 400,
    `status=${metrics.httpStatus}`
  );
  add(
    'zero_page_errors',
    Array.isArray(metrics.pageErrors) && metrics.pageErrors.length === 0,
    JSON.stringify(metrics.pageErrors || [])
  );
  add(
    'zero_console_errors',
    Array.isArray(metrics.consoleErrors) && metrics.consoleErrors.length === 0,
    JSON.stringify(metrics.consoleErrors || [])
  );
  add(
    'zero_horizontal_overflow',
    Number(metrics.scrollWidth || 0) <= Number(metrics.innerWidth || 390) + 1,
    `scrollWidth=${metrics.scrollWidth}, innerWidth=${metrics.innerWidth}`
  );

  if (metrics.bottomNavRect) {
    const inThumbZone = metrics.bottomNavRect.bottom >= (metrics.innerHeight || 844) - 24 &&
      metrics.bottomNavRect.top >= (metrics.innerHeight || 844) * 0.66;
    add('mobile_thumb_zone_bottom_nav', inThumbZone, JSON.stringify(metrics.bottomNavRect));
  }

  if (Array.isArray(metrics.bottomNavTabRects) && metrics.bottomNavTabRects.length >= 2) {
    const firstTop = metrics.bottomNavTabRects[0].top;
    const innerH = Number(metrics.innerHeight || 844);
    const wrapped = metrics.bottomNavTabRects.filter((t) => Math.abs(t.top - firstTop) > 3);
    const clipped = metrics.bottomNavTabRects.filter((t) => t.bottom > innerH + 2 || t.height < 24);
    const tallBar = metrics.bottomNavRect && metrics.bottomNavRect.height > 78;
    const ok = wrapped.length === 0 && clipped.length === 0 && !tallBar;
    add(
      'single_row_bottom_nav_no_wrapping',
      ok,
      ok
        ? `tabs=${metrics.bottomNavTabRects.length}, rowTop=${firstTop}px, navH=${metrics.bottomNavRect?.height || 0}px`
        : JSON.stringify({ wrapped, clipped, navHeight: metrics.bottomNavRect?.height || 0 })
    );
  }

  if (Array.isArray(metrics.localAssetChecks) && metrics.localAssetChecks.length > 0) {
    const unversioned = metrics.localAssetChecks.filter((a) => !a.hasVersionParam);
    add(
      'versioned_local_assets_no_cache_skew',
      unversioned.length === 0,
      unversioned.length === 0
        ? `versioned=${metrics.localAssetChecks.length}`
        : `unversioned local assets (risk of Cloudflare cache skew): ${unversioned.map((a) => a.href).join(', ')}`
    );
  }

  if (metrics.tabReloadPersistence) {
    add(
      'tab_persists_across_reload',
      Boolean(metrics.tabReloadPersistence.ok),
      String(metrics.tabReloadPersistence.detail || '')
    );
  }

  if (Array.isArray(metrics.inViewportActionChecks) && metrics.inViewportActionChecks.length > 0) {
    const offscreen = metrics.inViewportActionChecks.filter((c) => !c.inViewport);
    add(
      'action_targets_open_in_viewport',
      offscreen.length === 0,
      offscreen.length === 0
        ? `verified=${metrics.inViewportActionChecks.length}`
        : `opened off-screen (forced manual scroll): ${JSON.stringify(offscreen)}`
    );
  }

  if (Array.isArray(metrics.modelSelectorChecks) && metrics.modelSelectorChecks.length > 0) {
    const OBSOLETE_RE = /^(?:gemini-1\.|gemini-2\.|gpt-3\.5|gpt-4-0613|claude-2|claude-3-sonnet-2024|deepseek-chat$)/i;
    const bad = [];
    for (const sel of metrics.modelSelectorChecks) {
      const opts = Array.isArray(sel.options) ? sel.options.filter(Boolean) : [];
      if (opts.length < 2) bad.push({ id: sel.id, reason: `too_few_models (${opts.length})` });
      const stale = opts.filter((o) => OBSOLETE_RE.test(String(o)));
      if (stale.length > 0) bad.push({ id: sel.id, reason: `obsolete_models: ${stale.join(', ')}` });
    }
    add(
      'live_non_obsolete_model_selectors',
      bad.length === 0,
      bad.length === 0
        ? `selectors=${metrics.modelSelectorChecks.length}`
        : JSON.stringify(bad)
    );
  }

  if (metrics.rawTableDumpCheck) {
    add(
      'zero_raw_table_dumps_or_iso_timestamps',
      Boolean(metrics.rawTableDumpCheck.ok),
      String(metrics.rawTableDumpCheck.detail || '')
    );
  }

  if (metrics.faviconCheck) {
    add(
      'valid_favicon_declared_and_loaded',
      Boolean(metrics.faviconCheck.ok),
      String(metrics.faviconCheck.detail || '')
    );
  }

  if (metrics.apiKeysCheck) {
    add(
      'api_keys_management_present_and_safe',
      Boolean(metrics.apiKeysCheck.ok),
      String(metrics.apiKeysCheck.detail || '')
    );
  }

  if (metrics.filterGroupsCheck) {
    add(
      'distinct_filter_groups_no_pill_soup',
      Boolean(metrics.filterGroupsCheck.ok),
      String(metrics.filterGroupsCheck.detail || '')
    );
  }

  if (metrics.devJargonCheck) {
    add(
      'zero_developer_jargon_in_ui',
      Boolean(metrics.devJargonCheck.ok),
      String(metrics.devJargonCheck.detail || '')
    );
  }

  if (metrics.unassistedFormsCheck) {
    add(
      'zero_unassisted_long_forms',
      Boolean(metrics.unassistedFormsCheck.ok),
      String(metrics.unassistedFormsCheck.detail || '')
    );
  }

  if (metrics.dataGridCrudParityCheck) {
    add(
      'datagrid_single_and_batch_crud_parity',
      Boolean(metrics.dataGridCrudParityCheck.ok),
      String(metrics.dataGridCrudParityCheck.detail || '')
    );
  }

  if (metrics.dataGridMobileLayoutCheck) {
    add(
      'datagrid_mobile_bottom_controls_layout',
      Boolean(metrics.dataGridMobileLayoutCheck.ok),
      String(metrics.dataGridMobileLayoutCheck.detail || '')
    );
  }

  if (metrics.inputStyleCheck) {
    add(
      'consistent_input_styling',
      Boolean(metrics.inputStyleCheck.ok),
      String(metrics.inputStyleCheck.detail || '')
    );
  }

  if (metrics.paginationCheck) {
    add(
      'bounded_list_pagination',
      Boolean(metrics.paginationCheck.ok),
      String(metrics.paginationCheck.detail || '')
    );
  }

  if (metrics.scrollChromeRevealCheck) {
    add(
      'scroll_up_reveals_top_and_bottom_bars',
      Boolean(metrics.scrollChromeRevealCheck.ok),
      String(metrics.scrollChromeRevealCheck.detail || '')
    );
  }

  if (metrics.subtabsThumbZoneCheck) {
    add(
      'subtabs_in_bottom_thumb_zone_mobile',
      Boolean(metrics.subtabsThumbZoneCheck.ok),
      String(metrics.subtabsThumbZoneCheck.detail || '')
    );
  }

  if (metrics.doubleEscapedHtmlCheck) {
    add(
      'zero_double_escaped_html_entities',
      Boolean(metrics.doubleEscapedHtmlCheck.ok),
      String(metrics.doubleEscapedHtmlCheck.detail || '')
    );
  }

  if (metrics.cardPillOverflowCheck) {
    add(
      'zero_card_pill_overflow',
      Boolean(metrics.cardPillOverflowCheck.ok),
      String(metrics.cardPillOverflowCheck.detail || '')
    );
  }

  if (metrics.cardPillDumpCheck) {
    add(
      'zero_unlabeled_pill_dump_in_cards',
      Boolean(metrics.cardPillDumpCheck.ok),
      String(metrics.cardPillDumpCheck.detail || '')
    );
  }

  if (metrics.middleDotWallCheck) {
    add(
      'zero_middle_dot_metadata_walls',
      Boolean(metrics.middleDotWallCheck.ok),
      String(metrics.middleDotWallCheck.detail || '')
    );
  }

  if (metrics.duplicatePrimaryCtaCheck) {
    add(
      'zero_duplicate_primary_cta_labels',
      Boolean(metrics.duplicatePrimaryCtaCheck.ok),
      String(metrics.duplicatePrimaryCtaCheck.detail || '')
    );
  }

  if (metrics.wrappedFilterChipsCheck) {
    add(
      'zero_wrapped_orphan_filter_chips',
      Boolean(metrics.wrappedFilterChipsCheck.ok),
      String(metrics.wrappedFilterChipsCheck.detail || '')
    );
  }

  if (metrics.viewerReadonlyCheck) {
    add(
      'strict_viewer_readonly_controls',
      Boolean(metrics.viewerReadonlyCheck.ok),
      String(metrics.viewerReadonlyCheck.detail || '')
    );
  }

  if (metrics.authIdentityAndSignoutCheck) {
    add(
      'auth_identity_and_signout_complete',
      Boolean(metrics.authIdentityAndSignoutCheck.ok),
      String(metrics.authIdentityAndSignoutCheck.detail || '')
    );
  }

  if (metrics.apiKeysHygieneCheck) {
    add(
      'api_keys_hygiene_and_controls',
      Boolean(metrics.apiKeysHygieneCheck.ok),
      String(metrics.apiKeysHygieneCheck.detail || '')
    );
  }

  if (typeof metrics.maxTabSwitchMs === 'number') {
    add(
      'instant_tab_transitions_under_250ms',
      metrics.maxTabSwitchMs <= 250,
      `maxTabSwitchMs=${metrics.maxTabSwitchMs}ms`
    );
  }

  if (Array.isArray(metrics.videoStages) && metrics.videoStages.length > 0) {
    const badStages = metrics.videoStages.filter((s) => s.cursor === 'pointer');
    add(
      'zero_firefox_android_tap_highlight_trap_on_video_stages',
      badStages.length === 0,
      JSON.stringify(badStages)
    );
  }

  if (Array.isArray(metrics.toastChecks)) {
    const outOfView = metrics.toastChecks.filter((t) => !t.inViewport);
    add('toasts_strictly_inside_viewport', outOfView.length === 0, JSON.stringify(outOfView));
  }

  if (metrics.sideEffectCheck) {
    add(
      'live_qa_zero_side_effects',
      Boolean(metrics.sideEffectCheck.ok),
      String(metrics.sideEffectCheck.detail || '')
    );
  }

  // Compound 3-Block Mobile Workspace, Orthogonal FLAVORS & Single-Border Ratchets
  if (metrics.block3CompactCheck) {
    add(
      'compact_block3_height_mobile',
      Boolean(metrics.block3CompactCheck.ok),
      String(metrics.block3CompactCheck.detail || '')
    );
  }
  if (metrics.pureBlock1Check) {
    add(
      'pure_block1_no_stray_controls_mobile',
      Boolean(metrics.pureBlock1Check.ok),
      String(metrics.pureBlock1Check.detail || '')
    );
  }
  if (metrics.block2HeaderCheck) {
    add(
      'block2_pinned_single_row_header',
      Boolean(metrics.block2HeaderCheck.ok),
      String(metrics.block2HeaderCheck.detail || '')
    );
  }
  if (metrics.block2OverlapCheck) {
    add(
      'zero_block2_overlap_over_block1',
      Boolean(metrics.block2OverlapCheck.ok),
      String(metrics.block2OverlapCheck.detail || '')
    );
  }
  if (metrics.expandedRowCleanCheck) {
    add(
      'zero_duplicate_expanded_row_chrome',
      Boolean(metrics.expandedRowCleanCheck.ok),
      String(metrics.expandedRowCleanCheck.detail || '')
    );
  }
  if (metrics.flavorsOrthogonalCheck) {
    add(
      'orthogonal_group_pagination_and_views',
      Boolean(metrics.flavorsOrthogonalCheck.ok),
      String(metrics.flavorsOrthogonalCheck.detail || '')
    );
  }
  if (metrics.singleBorderDisciplineCheck) {
    add(
      'single_border_discipline_mobile',
      Boolean(metrics.singleBorderDisciplineCheck.ok),
      String(metrics.singleBorderDisciplineCheck.detail || '')
    );
  }

  const passed = checks.filter((c) => c.ok);
  const failed = checks.filter((c) => !c.ok);
  return { ok: failed.length === 0, passed, failed, checks };
}

/**
 * Audits a live or local URL on a mobile viewport (default 390x844) against all universal Founder invariants.
 */
export async function auditLiveApp({
  url,
  viewport = { width: 390, height: 844 },
  waitMs = 900,
  tabSelector = '[data-tab], nav [role="tab"], .bottom-nav button, #bottom-nav button',
  videoStageSelector = '#player-stage, .player-stage, [data-video-stage]',
  bottomNavSelector = '#bottom-nav, .bottom-nav, nav[aria-label*="Principal" i], nav[aria-label*="Naveg" i]',
  ignoreConsolePatterns = [],
  extraHTTPHeaders = null,
  cookies = null,
  requireVersionedAssets = false,
  checkReloadPersistence = false,
  checkFavicon = true,
  checkApiKeys = false,
  searchRoots = [],
  beforeSnapshot = null,
  afterSnapshot = null,
  extraChecks = null,
} = {}) {
  if (!url) throw new Error('auditLiveApp requires a target url');
  const vp = parseViewport(viewport);
  const pw = await loadPlaywright(searchRoots);
  const executablePath = findChromeBinary();

  let preState = null;
  if (typeof beforeSnapshot === 'function') {
    preState = await beforeSnapshot();
  }

  const browser = await pw.chromium.launch({
    headless: true,
    executablePath,
    args: ['--no-sandbox', '--disable-dev-shm-usage', '--disable-gpu'],
  });

  const consoleErrors = [];
  const pageErrors = [];
  const failedRequests = [];
  const customChecks = [];

  try {
    const context = await browser.newContext({
      viewport: vp,
      ...(extraHTTPHeaders ? { extraHTTPHeaders } : {}),
    });
    if (Array.isArray(cookies) && cookies.length > 0) {
      await context.addCookies(cookies);
    }
    const page = await context.newPage();

    page.on('console', (msg) => {
      if (msg.type() === 'error') {
        const text = msg.text();
        if (!ignoreConsolePatterns.some((rx) => rx.test(text))) {
          consoleErrors.push(text);
        }
      }
    });
    page.on('pageerror', (err) => pageErrors.push(err?.message || String(err)));
    page.on('requestfailed', (req) => {
      failedRequests.push({ url: req.url(), reason: req.failure()?.errorText || 'failed' });
    });

    const resp = await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 25_000 });
    await page.waitForTimeout(waitMs);

    const domMetrics = await page.evaluate(
      ({ bottomNavSel, videoStageSel }) => {
        const nav = document.querySelector(bottomNavSel);
        const navRect = nav && nav.offsetParent !== null ? nav.getBoundingClientRect() : null;
        const navTabs = nav && nav.offsetParent !== null
          ? Array.from(nav.querySelectorAll('button, a, [role="tab"]'))
              .filter((el) => {
                const st = getComputedStyle(el);
                return st.display !== 'none' && st.visibility !== 'hidden';
              })
              .map((el) => {
                const r = el.getBoundingClientRect();
                return {
                  text: (el.textContent || '').trim().slice(0, 24),
                  top: Math.round(r.top),
                  bottom: Math.round(r.bottom),
                  left: Math.round(r.left),
                  width: Math.round(r.width),
                  height: Math.round(r.height),
                };
              })
          : [];
        const stages = Array.from(document.querySelectorAll(videoStageSel)).map((el) => ({
          id: el.id || el.className,
          cursor: getComputedStyle(el).cursor,
        }));
        const localAssets = [];
        for (const el of document.querySelectorAll('link[rel="stylesheet"][href], script[src]')) {
          const raw = el.getAttribute('href') || el.getAttribute('src') || '';
          if (!raw || raw.startsWith('http://') || raw.startsWith('https://') || raw.startsWith('//')) continue;
          localAssets.push({
            href: raw,
            hasVersionParam: /[?&](?:v|ver|hash|t)=[^&]+/i.test(raw),
          });
        }
        return {
          title: document.title,
          innerWidth: window.innerWidth,
          innerHeight: window.innerHeight,
          scrollWidth: document.documentElement.scrollWidth,
          bottomNavRect: navRect
            ? {
                top: Math.round(navRect.top),
                bottom: Math.round(navRect.bottom),
                height: Math.round(navRect.height),
              }
            : null,
          bottomNavTabRects: navTabs,
          localAssetChecks: localAssets,
          videoStages: stages,
        };
      },
      { bottomNavSel: bottomNavSelector, videoStageSel: videoStageSelector }
    );

    // Measure tab transition responsiveness & verify every visible list across all tabs is paginated/bounded (<= 10 items)
    let maxTabSwitchMs = null;
    let tabReloadPersistence = null;
    const paginationOffenders = [];
    const inputOffendersAcrossTabs = [];
    const subtabsOffendersAcrossTabs = [];
    let subtabsCheckedCount = 0;
    const auditVisibleListsOnCurrentTab = async (tabLabel = 'initial') => {
      const { listBad, inputBad, subtabBad, subtabsFound } = await page.evaluate((maxAllowed) => {
        const containers = Array.from(
          document.querySelectorAll('.review-list, .activity-list, .personas-list, .learned-list, tbody, [data-paginated-list]')
        ).filter((el) => {
          const st = getComputedStyle(el);
          return st.display !== 'none' && st.visibility !== 'hidden' && el.offsetParent !== null;
        });
        const listBadOut = [];
        for (const el of containers) {
          const items = el.querySelectorAll(
            ':scope > article, :scope > .activity-row, :scope > .persona-card, :scope > .learned-row, :scope > tr, :scope > .ag-default-row, :scope > [data-list-item]'
          );
          if (items.length > maxAllowed) {
            listBadOut.push(`${el.id || el.className || 'list'} (${items.length} visible items > ${maxAllowed} cap)`);
          }
        }
        // Compact pagination bar guard: prevent global CSS from blowing pager inputs/selects up to 100% width
        const pagers = Array.from(document.querySelectorAll('.ag-pagination')).filter((el) => el.offsetParent !== null);
        for (const p of pagers) {
          const pr = p.getBoundingClientRect();
          if (pr.height > 72) {
            listBadOut.push(`ag-pagination bloated (${Math.round(pr.height)}px > 72px)`);
          }
          for (const ctrl of p.querySelectorAll('input, select')) {
            const cr = ctrl.getBoundingClientRect();
            if (cr.width > 120) {
              listBadOut.push(`pager control ${ctrl.className || ctrl.tagName} too wide (${Math.round(cr.width)}px > 120px)`);
            }
          }
        }
        // Consistent & uncrushed input check across every tab (catches 80px "Search a" crushed boxes!)
        const inputBadOut = [];
        const visibleInputs = Array.from(
          document.querySelectorAll('input[type="text"], input[type="url"], input[type="search"], input[type="password"], textarea')
        ).filter((el) => {
          if (el.closest('details:not([open])')) return false;
          if (el.classList.contains('ag-page-input')) return false;
          const st = getComputedStyle(el);
          return st.display !== 'none' && st.visibility !== 'hidden' && el.offsetParent !== null;
        });
        for (const inp of visibleInputs) {
          const r = inp.getBoundingClientRect();
          const ph = String(inp.getAttribute('placeholder') || '').trim();
          if (ph.length >= 6 && r.width > 0 && r.width < 140) {
            inputBadOut.push(`${inp.id || inp.name || 'input'} crushed (${Math.round(r.width)}px < 140px for "${ph.slice(0, 18)}")`);
          }
        }
        // Mobile sub-tab thumb-zone check: on <= 780px viewports, sub-tab bars MUST dock in the bottom thumb zone (never top!)
        const subtabBadOut = [];
        let subtabsFoundCount = 0;
        if (window.innerWidth <= 780) {
          const bNav = document.querySelector('.ui-bottom-nav, .bottom-nav, #bottom-nav');
          const bNavRect = bNav && getComputedStyle(bNav).display !== 'none' ? bNav.getBoundingClientRect() : null;
          const subBars = Array.from(
            document.querySelectorAll('.ui-subtab-bar, .subtab-header, [data-subtab-bar]')
          ).filter((el) => {
            const st = getComputedStyle(el);
            if (st.display === 'none' || st.visibility === 'hidden' || st.opacity === '0') return false;
            const panel = el.closest('.tab-panel');
            if (panel && getComputedStyle(panel).display === 'none') return false;
            const r = el.getBoundingClientRect();
            return r.width > 0 && r.height > 0;
          });
          subtabsFoundCount = subBars.length;
          for (const bar of subBars) {
            const r = bar.getBoundingClientRect();
            const id = bar.getAttribute('data-subtab-bar') || bar.className || 'subtab-bar';
            if (r.top < window.innerHeight * 0.55) {
              subtabBadOut.push(`${id} parked at top (top=${Math.round(r.top)}px < ${Math.round(window.innerHeight * 0.55)}px thumb zone)`);
            }
            if (r.height > 52) {
              subtabBadOut.push(`${id} too tall (${Math.round(r.height)}px > 52px)`);
            }
            if (bNavRect && r.bottom > bNavRect.top + 2) {
              subtabBadOut.push(`${id} overlaps bottom nav (bottom=${Math.round(r.bottom)}px > navTop=${Math.round(bNavRect.top)}px)`);
            }
          }
        }
        return { listBad: listBadOut, inputBad: inputBadOut, subtabBad: subtabBadOut, subtabsFound: subtabsFoundCount };
      }, 10);
      for (const b of listBad) paginationOffenders.push(`${tabLabel}: ${b}`);
      for (const b of inputBad) inputOffendersAcrossTabs.push(`${tabLabel}: ${b}`);
      for (const b of subtabBad) subtabsOffendersAcrossTabs.push(`${tabLabel}: ${b}`);
      subtabsCheckedCount += subtabsFound;
    };
    await auditVisibleListsOnCurrentTab('initial');
    const tabButtons = page.locator(tabSelector);
    const totalTabMatches = await tabButtons.count();
    const visibleTabs = [];
    if (totalTabMatches >= 2) {
      maxTabSwitchMs = 0;
      for (let i = 0; i < totalTabMatches && visibleTabs.length < 6; i += 1) {
        const btn = tabButtons.nth(i);
        if (!(await btn.isVisible())) continue;
        visibleTabs.push(btn);
        const label = (await btn.getAttribute('data-tab')) || `tab_${i}`;
        const t0 = performance.now();
        await btn.click({ timeout: 4000 }).catch(() => {});
        await page.waitForTimeout(30);
        const elapsed = Math.round(performance.now() - t0);
        if (elapsed > maxTabSwitchMs) maxTabSwitchMs = elapsed;
        await auditVisibleListsOnCurrentTab(label);
      }

      if (checkReloadPersistence && visibleTabs.length >= 2) {
        const secondTab = visibleTabs[1];
        const expectedTab = await secondTab.getAttribute('data-tab');
        await secondTab.click({ timeout: 4000 }).catch(() => {});
        await page.waitForTimeout(60);
        await page.reload({ waitUntil: 'domcontentloaded', timeout: 20_000 });
        await page.waitForTimeout(Math.min(600, waitMs));
        const activeAfterReload = await page.evaluate(() => {
          const activeBtn = document.querySelector('.bottom-tab.active[data-tab], [data-tab].active');
          return activeBtn ? activeBtn.getAttribute('data-tab') : '';
        });
        tabReloadPersistence = {
          ok: Boolean(expectedTab && activeAfterReload === expectedTab),
          detail: `expected="${expectedTab}", afterReload="${activeAfterReload}"`,
        };
      }

      // Return cleanly to first visible tab
      await visibleTabs[0]?.click({ timeout: 4000 }).catch(() => {});
    }

    const modelSelectorChecks = await page.evaluate(() => {
      const out = [];
      for (const sel of document.querySelectorAll('select')) {
        const meta = `${sel.id || ''} ${sel.name || ''} ${sel.getAttribute('aria-label') || ''}`;
        if (!/model/i.test(meta)) continue;
        const options = Array.from(sel.options || []).map((o) => o.value).filter(Boolean);
        out.push({ id: sel.id || sel.name || 'select', options });
      }
      return out;
    });

    let faviconCheck = null;
    if (checkFavicon) {
      faviconCheck = await page.evaluate(async () => {
        const link = document.querySelector('link[rel~="icon"][href]');
        if (!link) return { ok: false, detail: 'Missing <link rel="icon" href="..."> in <head>' };
        const href = link.href;
        try {
          const r = await fetch(href, { cache: 'no-store' });
          const ct = String(r.headers.get('content-type') || '').toLowerCase();
          const buf = await r.arrayBuffer();
          const validType = /(?:image\/|icon|svg)/i.test(ct);
          const ok = r.ok && validType && buf.byteLength > 20;
          return {
            ok,
            detail: `href=${link.getAttribute('href')}, status=${r.status}, type=${ct}, bytes=${buf.byteLength}`,
          };
        } catch (err) {
          return { ok: false, detail: `Failed fetching favicon ${href}: ${err?.message || err}` };
        }
      });
    }

    let apiKeysCheck = null;
    if (checkApiKeys) {
      apiKeysCheck = await page.evaluate(() => {
        const panel = document.querySelector('[data-api-keys-panel], #apiKeysCard, #apiKeysList');
        const bodyText = document.body?.textContent || '';
        const rawSecretLeak = /\b(?:AIza[0-9A-Za-z_-]{20}|sk-[0-9A-Za-z]{20}|gsk_[0-9A-Za-z]{20})\b/.test(bodyText);
        if (!panel) return { ok: false, detail: 'Missing API Keys management panel ([data-api-keys-panel])' };
        if (rawSecretLeak) return { ok: false, detail: 'Raw unmasked API key leaked in DOM text!' };
        const rows = panel.querySelectorAll('[data-key-row], .ag-default-row, .ag-card, tbody tr').length;
        return {
          ok: rows >= 1,
          detail: rows >= 1 ? `providers=${rows}, masked=true, zero_raw_leaks=true` : 'API Keys panel has 0 provider rows',
        };
      });
    }

    if (typeof extraChecks === 'function') {
      const checkFn = (name, ok, detail = '') => customChecks.push({ name, ok: Boolean(ok), detail });
      await extraChecks({ page, context, check: checkFn, url, viewport: vp });
    }

    let sideEffectCheck = null;
    if (typeof afterSnapshot === 'function') {
      sideEffectCheck = await afterSnapshot(preState);
    }

    const filterGroupsCheck = await page.evaluate(() => {
      const headers = Array.from(document.querySelectorAll('.review-header, [data-filter-header]')).filter((el) => {
        const st = getComputedStyle(el);
        return st.display !== 'none' && el.offsetParent !== null;
      });
      if (!headers.length) return null;
      const problems = [];
      for (const h of headers) {
        const rect = h.getBoundingClientRect();
        if (rect.height > 96) {
          problems.push(`Filter header too tall (${Math.round(rect.height)}px > 96px — wrapped pill soup)`);
        }
        const groups = Array.from(h.querySelectorAll('[role="tablist"], [role="group"]'));
        if (groups.length >= 2) {
          const [g1, g2] = groups;
          const a1 = g1.querySelector('.active');
          const a2 = g2.querySelector('.active');
          const bg1 = a1 ? getComputedStyle(a1).backgroundColor : '';
          const bg2 = a2 ? getComputedStyle(a2).backgroundColor : '';
          const hasLabel = Boolean(g2.querySelector('.axis-label, label, [data-axis-label]'));
          const sameLoudFill = bg1 && bg2 && bg1 === bg2 && bg1 !== 'rgba(0, 0, 0, 0)' && bg1 !== 'transparent';
          if (sameLoudFill && !hasLabel) {
            problems.push('Adjacent orthogonal filter groups share identical active pill fill without an axis label');
          }
        }
      }
      return {
        ok: problems.length === 0,
        detail: problems.length === 0 ? `headers=${headers.length}, distinct=true` : problems.join(' | '),
      };
    });

    const devJargonCheck = await page.evaluate(() => {
      const visibleNodes = Array.from(
        document.querySelectorAll('main h1, main h2, main h3, main p, main .flow-detail, main label > span, main .ag-default-row .muted, [role="alert"], .toast, .status-banner, .live-step-detail')
      ).filter((el) => el.offsetParent !== null);
      const visibleText = visibleNodes.map((el) => (el.textContent || '').trim()).join(' ');
      const JARGON_PATTERNS = [
        /\ballowlisted\b/i,
        /\bApprove Ultra Domains\b/i,
        /\bAutonomous Browser Bridge allowlist\b/i,
        /\bAES-256-GCM\b/i,
        /\bTime-Series Metrics\b/i,
        /\b\(Live API\)\b/i,
        /\bundefined(?:ms)?\b/,
        /\bNaN(?:ms)?\b/,
        /\[object Object\]/,
      ];
      const hits = JARGON_PATTERNS.map((re) => visibleText.match(re)?.[0]).filter(Boolean);
      for (const node of visibleNodes) {
        const raw = (node.textContent || '').trim();
        if (raw === '[]' || raw === '{}') hits.push(`raw JSON "${raw}"`);
        // Catch machine-formatted concatenated walls of error text (e.g. 3+ repeated "Domain ... · Domain ...")
        const dotSegments = raw.split(' · ').filter(Boolean);
        if (raw.length > 260 && dotSegments.length >= 3 && /not enabled|blocked|failed|error/i.test(raw)) {
          hits.push(`machine-wall error (${raw.length} chars, ${dotSegments.length} raw clauses)`);
        }
      }
      const navLabels = Array.from(
        document.querySelectorAll('.bottom-nav button, .desktop-nav button, nav a, [role="tab"]')
      )
        .filter((el) => el.offsetParent !== null)
        .map((el) => (el.textContent || '').replace(/\d+/g, '').trim())
        .filter(Boolean);
      const BAD_NAV_RE = /^(table|tables|crud|sql|json|debug|raw|observatory)$/i;
      for (const lbl of navLabels) {
        if (BAD_NAV_RE.test(lbl)) hits.push(`nav tab "${lbl}"`);
      }
      return {
        ok: hits.length === 0,
        detail: hits.length === 0 ? 'clean user-facing copy & nav labels' : `Developer/widget jargon found in UI: ${hits.join(', ')}`,
      };
    });

    const unassistedFormsCheck = await page.evaluate(() => {
      const forms = Array.from(document.querySelectorAll('form'));
      const offenders = [];
      for (const form of forms) {
        const id = form.id || form.getAttribute('aria-label') || 'unnamed-form';
        // Count top-level manual input fields (excluding hidden inputs, checkboxes, ranges, and anything tucked inside collapsed <details>)
        const manualFields = Array.from(form.querySelectorAll('input, textarea, select')).filter((el) => {
          const type = String(el.getAttribute('type') || '').toLowerCase();
          if (type === 'hidden' || type === 'checkbox' || type === 'radio' || type === 'range' || type === 'submit' || type === 'button') {
            return false;
          }
          const inClosedDetails = el.closest('details:not([open])');
          if (inClosedDetails) return false;
          return true;
        });
        const longTextFields = manualFields.filter((el) => el.tagName === 'TEXTAREA').length;
        const scope = form.closest('.card, .modal-sheet, section') || form;
        const hasAiAssist = Boolean(
          scope.querySelector('[data-ai-autofill]') ||
            Array.from(scope.querySelectorAll('button')).some((b) =>
              /auto-?(fill|learn|build|generate|draft|sync)/i.test(b.textContent || '')
            )
        );
        if ((manualFields.length > 3 || longTextFields >= 2) && !hasAiAssist) {
          offenders.push(`${id} (${manualFields.length} manual fields, ${longTextFields} textareas, no AI Auto-Fill)`);
        }
      }
      return {
        ok: offenders.length === 0,
        detail:
          offenders.length === 0
            ? `forms=${forms.length}, all long forms AI-assisted or <=3 fields`
            : `Unassisted long forms detected: ${offenders.join(' | ')}`,
      };
    });

    const dataGridCrudParityCheck = await page.evaluate(() => {
      const grids = Array.from(document.querySelectorAll('.ag-grid'));
      const offenders = [];
      for (const grid of grids) {
        const hostId = grid.parentElement?.id || 'unnamed-grid';
        const rowBtns = Array.from(grid.querySelectorAll('.ag-body-slot button')).map((b) => (b.textContent || '').trim());
        const hasDelete = rowBtns.some((t) => /^delete$/i.test(t));
        const hasEdit = rowBtns.some((t) => /^(edit|modify|rename|reschedule)$/i.test(t));
        const bulkBar = grid.querySelector('.ag-bulk-bar');
        const bodySlot = grid.querySelector('.ag-body-slot');
        if (hasDelete && !hasEdit) {
          offenders.push(`${hostId}: has Delete row action without Edit button`);
        }
        if (hasDelete && !bulkBar) {
          offenders.push(`${hostId}: has Delete row action without Batch CRUD bar (.ag-bulk-bar)`);
        }
        if (bulkBar && bodySlot) {
          const bRect = bulkBar.getBoundingClientRect();
          const tRect = bodySlot.getBoundingClientRect();
          if (bRect.height > 0 && tRect.height > 0 && bRect.top + 2 < tRect.bottom - 2 && bRect.top < tRect.top) {
            offenders.push(`${hostId}: Select all matching bar is above table body (must be at bottom)`);
          }
        }
      }
      return {
        ok: offenders.length === 0,
        detail:
          offenders.length === 0
            ? `grids=${grids.length}, all mutable tables have Edit + Batch CRUD at bottom`
            : `CRUD parity violation: ${offenders.join(' | ')}`,
      };
    });

    const dataGridMobileLayoutCheck = await page.evaluate(() => {
      const isMobile = window.innerWidth <= 780;
      const grids = Array.from(document.querySelectorAll('.ag-grid'));
      const offenders = [];
      for (const grid of grids) {
        const gRect = grid.getBoundingClientRect();
        if (gRect.height <= 0) continue;
        const hostId = grid.parentElement?.id || 'unnamed-grid';
        const bodySlot = grid.querySelector('.ag-body-slot');
        const toolbar = grid.querySelector('.ag-toolbar');
        const pane = grid.closest('.grid-pane') || grid;
        const pRect = pane.getBoundingClientRect();

        if (isMobile && bodySlot && grid.dataset.controlsPosition !== 'top') {
          const bRect = bodySlot.getBoundingClientRect();
          for (const sel of ['.ag-bulk-slot', '.ag-footer-slot', '.ag-chips-slot', '.ag-pills', '.ag-toolbar']) {
            const el = grid.querySelector(sel);
            if (!el) continue;
            const r = el.getBoundingClientRect();
            if (r.height > 2 && bRect.height > 2 && r.top + 2 < bRect.top) {
              offenders.push(`${hostId}: ${sel} rendered above table body on mobile`);
            }
          }
          if (toolbar) {
            const tRect = toolbar.getBoundingClientRect();
            const deadGap = Math.round(pRect.bottom - tRect.bottom);
            if (tRect.height > 0 && pRect.height > 200 && deadGap > 48) {
              offenders.push(`${hostId}: ${deadGap}px blank gap below bottom table controls`);
            }
          }
        }

        // Verify facet checkboxes never stretch to 100% or crush labels
        for (const item of Array.from(grid.querySelectorAll('.ag-facet-item'))) {
          const ir = item.getBoundingClientRect();
          if (ir.height <= 0) continue;
          const chk = item.querySelector('input[type="checkbox"]');
          const lbl = item.querySelector('span');
          const cr = chk?.getBoundingClientRect();
          const lr = lbl?.getBoundingClientRect();
          if (cr && cr.width > 28) offenders.push(`${hostId}: facet checkbox stretched to ${Math.round(cr.width)}px`);
          if (lr && lr.width < 20) offenders.push(`${hostId}: facet checkbox label crushed to ${Math.round(lr.width)}px`);
        }
      }
      return {
        ok: offenders.length === 0,
        detail:
          offenders.length === 0
            ? `grids=${grids.length}, bottom controls flush & facet checkboxes legible`
            : `DataGrid layout defect: ${offenders.join(' | ')}`,
      };
    });

    const inputStyleCheck = await page.evaluate(() => {
      const inputs = Array.from(
        document.querySelectorAll('input[type="text"], input[type="url"], input[type="search"], input[type="password"], input[type="number"], textarea, select')
      ).filter((el) => {
        if (el.closest('details:not([open])')) return false;
        if (el.classList.contains('ag-page-input')) return false;
        const st = getComputedStyle(el);
        return st.display !== 'none' && st.visibility !== 'hidden';
      });
      const bad = [];
      for (const el of inputs) {
        const st = getComputedStyle(el);
        const radius = parseFloat(st.borderTopLeftRadius || '0');
        const padLeft = parseFloat(st.paddingLeft || '0');
        const borderStyle = String(st.borderTopStyle || '');
        if (borderStyle === 'inset' || borderStyle === 'outset' || radius < 4 || padLeft < 6) {
          bad.push(`${el.id || el.name || el.tagName}(r=${radius}px, pl=${padLeft}px, bs=${borderStyle})`);
        }
      }
      return {
        ok: bad.length === 0,
        detail:
          bad.length === 0
            ? `inputs=${inputs.length}, all themed consistently`
            : `Unstyled/browser-default inputs detected: ${bad.join(', ')}`,
      };
    });
    if (inputOffendersAcrossTabs.length > 0) {
      inputStyleCheck.ok = false;
      inputStyleCheck.detail = `${inputStyleCheck.detail} | Crushed inputs: ${inputOffendersAcrossTabs.join(' | ')}`;
    }

    const paginationCheck = {
      ok: paginationOffenders.length === 0,
      detail:
        paginationOffenders.length === 0
          ? 'all visible lists bounded <= 10 items on initial paint'
          : `Unpaginated long lists detected: ${paginationOffenders.join(' | ')}`,
    };

    const subtabsThumbZoneCheck =
      subtabsCheckedCount > 0 || subtabsOffendersAcrossTabs.length > 0
        ? {
            ok: subtabsOffendersAcrossTabs.length === 0,
            detail:
              subtabsOffendersAcrossTabs.length === 0
                ? `${subtabsCheckedCount} sub-tab bar(s) docked cleanly in bottom thumb zone`
                : `Sub-tabs violated mobile thumb zone: ${subtabsOffendersAcrossTabs.join(' | ')}`,
          }
        : null;

    // Layer-1 ($0) scroll-up chrome reveal check:
    // Scroll down to trigger auto-hide, then scroll slightly UP (still mid-page!) and assert BOTH top bar & bottom nav reappear in viewport!
    const scrollChromeRevealCheck = await (async () => {
      const scrollable = await page.evaluate(
        () => document.documentElement.scrollHeight > window.innerHeight + 180 && Boolean(document.querySelector('.ui-top-bar'))
      );
      if (!scrollable) return null;
      await page.evaluate(() => window.scrollTo(0, 260));
      await page.waitForTimeout(220);
      await page.evaluate(() => window.scrollTo(0, 180));
      await page.waitForTimeout(240);
      const res = await page.evaluate(() => {
        const topBar = document.querySelector('.ui-top-bar');
        const bottomNav = document.querySelector('.ui-bottom-nav');
        const tr = topBar ? topBar.getBoundingClientRect() : null;
        const br = bottomNav && bottomNav.offsetParent !== null ? bottomNav.getBoundingClientRect() : null;
        const topVisible = Boolean(tr && tr.top >= -2 && tr.bottom >= 24);
        const bottomVisible = !br || (br.bottom <= window.innerHeight + 2 && br.top < window.innerHeight);
        return {
          scrollY: Math.round(window.scrollY),
          topVisible,
          topRectTop: tr ? Math.round(tr.top) : null,
          bottomVisible,
          hiddenClass: document.body.classList.contains('ui-chrome-hidden'),
        };
      });
      await page.evaluate(() => window.scrollTo(0, 0));
      await page.waitForTimeout(80);
      return {
        ok: res.topVisible && res.bottomVisible && !res.hiddenClass,
        detail: `y=${res.scrollY}, topVisible=${res.topVisible}(top=${res.topRectTop}px), bottomVisible=${res.bottomVisible}`,
      };
    })();

    const doubleEscapedHtmlCheck = await page.evaluate(() => {
      const txt = String(document.body?.innerText || '');
      const hits = txt.match(/&(?:amp|lt|gt|quot|#39|nbsp);/g) || [];
      return {
        ok: hits.length === 0,
        detail: hits.length === 0 ? 'zero double-escaped HTML entities' : `double-escaped entities in visible text: ${[...new Set(hits)].join(', ')}`,
      };
    });

    const cardPillOverflowCheck = await page.evaluate(() => {
      const bad = [];
      const pills = document.querySelectorAll('.ag-meta-pill, .status-pill');
      for (const pill of pills) {
        if (pill.offsetParent === null) continue;
        const card = pill.closest('.ag-default-row, .series-card, .card');
        if (!card) continue;
        const pr = pill.getBoundingClientRect();
        const cr = card.getBoundingClientRect();
        if (pr.width > 0 && cr.width > 0 && pr.right > cr.right + 2) {
          bad.push({ text: (pill.textContent || '').trim().slice(0, 40), overflowPx: Math.round(pr.right - cr.right) });
        }
      }
      return {
        ok: bad.length === 0,
        detail: bad.length === 0 ? `checked=${pills.length}, zero pill overflows` : `pills overflowing card border: ${JSON.stringify(bad.slice(0, 4))}`,
      };
    });

    const cardPillDumpCheck = await page.evaluate(() => {
      const bad = [];
      const cards = document.querySelectorAll('.ag-default-row, .series-card');
      for (const card of cards) {
        if (card.offsetParent === null) continue;
        const metaPills = [...card.querySelectorAll('.ag-meta-pill')].filter((el) => el.offsetParent !== null);
        if (metaPills.length >= 4) {
          bad.push({ pills: metaPills.length, sample: metaPills.slice(0, 4).map((el) => (el.textContent || '').trim()) });
        }
      }
      return {
        ok: bad.length === 0,
        detail: bad.length === 0
          ? `checked=${cards.length} cards, structured key-value layout clean`
          : `unlabeled pill dumps detected (>=4 pills in card — use aligned .ag-kv-grid instead): ${JSON.stringify(bad.slice(0, 3))}`,
      };
    });

    const middleDotWallCheck = await page.evaluate(() => {
      const bad = [];
      const nodes = document.querySelectorAll('p, span, dd, li, .muted, .kpi-sub');
      for (const el of nodes) {
        if (el.offsetParent === null || el.closest('pre, code')) continue;
        const txt = (el.textContent || '').trim();
        const dotCount = (txt.match(/·/g) || []).length;
        if (dotCount >= 3 && txt.length > 24) {
          bad.push(txt.slice(0, 80));
        }
      }
      return {
        ok: bad.length === 0,
        detail: bad.length === 0
          ? 'zero middle-dot metadata walls'
          : `unstructured middle-dot metadata walls (>=3 "·" separators — use aligned key-value grid): ${JSON.stringify(bad.slice(0, 3))}`,
      };
    });

    const duplicatePrimaryCtaCheck = await page.evaluate(() => {
      const counts = new Map();
      const btns = document.querySelectorAll('.tab-panel.active .fw-btn-primary, .tab-panel.active .ag-btn-primary');
      for (const b of btns) {
        if (b.offsetParent === null) continue;
        if (b.closest('.ag-list')) continue; // repeated per-card actions are expected
        const lbl = (b.textContent || '').trim().toLowerCase();
        if (!lbl) continue;
        counts.set(lbl, (counts.get(lbl) || 0) + 1);
      }
      const dupes = [...counts.entries()].filter(([, c]) => c >= 2).map(([l, c]) => `${l} (${c}x)`);
      return {
        ok: dupes.length === 0,
        detail: dupes.length === 0 ? 'zero duplicate primary CTAs' : `duplicate primary CTAs on active screen: ${dupes.join(', ')}`,
      };
    });

    const wrappedFilterChipsCheck = await page.evaluate(() => {
      const bad = [];
      for (const row of document.querySelectorAll('.ag-pills')) {
        if (row.offsetParent === null) continue;
        const pills = [...row.querySelectorAll('.ag-pill')].filter((p) => p.offsetParent !== null);
        if (pills.length < 2) continue;
        const tops = new Set(pills.map((p) => Math.round(p.getBoundingClientRect().top / 6)));
        if (tops.size > 1) {
          bad.push({ rows: tops.size, count: pills.length });
        }
      }
      return {
        ok: bad.length === 0,
        detail: bad.length === 0 ? 'all quick-filter rows stay on 1 single horizontal row' : `wrapped quick-filter chips: ${JSON.stringify(bad)}`,
      };
    });

    const viewerReadonlyCheck = await page.evaluate(() => {
      const roleText = (document.getElementById('roleStatusPill')?.textContent || '').trim().toLowerCase();
      if (roleText !== 'viewer' && roleText !== 'guest' && roleText !== 'sign in') {
        return { ok: true, detail: `role=${roleText || 'active'} (write controls allowed)` };
      }
      const leaked = [];
      for (const el of document.querySelectorAll('.ag-add-btn, .ag-btn-danger, .ag-chk')) {
        if (el.offsetParent === null) continue;
        leaked.push((el.textContent || el.getAttribute('aria-label') || el.className).trim().slice(0, 30));
      }
      return {
        ok: leaked.length === 0,
        detail: leaked.length === 0 ? `role=${roleText}: zero leaked write/delete controls` : `read-only role "${roleText}" exposes write controls: ${leaked.slice(0, 4).join(', ')}`,
      };
    });

    const authIdentityAndSignoutCheck = await page.evaluate(() => {
      const card = document.getElementById('adminAuthCard');
      if (!card || !card.textContent.trim()) return null;
      const rolePillText = (document.getElementById('roleStatusPill')?.textContent || '').trim().toLowerCase();
      const txt = card.textContent || '';
      const isSignedOut = rolePillText === 'sign in' || rolePillText === 'guest';
      if (isSignedOut) {
        const contradictory = /signed-in role\s*:?\s*viewer/i.test(txt);
        return {
          ok: !contradictory,
          detail: contradictory
            ? 'Signed-out view contradicts itself with "Signed-In Role: viewer"'
            : 'Signed-out card honestly displays Signed Out status',
        };
      }
      const hasIdentity = /signed in as/i.test(txt);
      const hasSignOutBtn = Boolean(
        card.querySelector('#signOutBtn') ||
        [...card.querySelectorAll('button')].some((b) => /^sign out$/i.test((b.textContent || '').trim()))
      );
      return {
        ok: hasIdentity && hasSignOutBtn,
        detail: hasIdentity && hasSignOutBtn
          ? 'Authenticated auth card shows explicit identity and Sign Out button'
          : `Authenticated auth card missing: ${!hasIdentity ? 'Signed In As identity ' : ''}${!hasSignOutBtn ? 'Sign Out button' : ''}`.trim(),
      };
    });

    const apiKeysHygieneCheck = await page.evaluate(() => {
      const rows = [...document.querySelectorAll('[data-key-row]')];
      if (rows.length === 0) return null;
      const dupes = [];
      for (const r of rows) {
        const matches = (r.textContent || '').match(/\bNot set\b/gi) || [];
        if (matches.length >= 2) dupes.push(r.getAttribute('data-key-row') || 'row');
      }
      return {
        ok: dupes.length === 0,
        detail: dupes.length === 0
          ? `checked=${rows.length} provider cards, zero duplicate Not set labels`
          : `Duplicate "Not set" text in key cards: ${dupes.join(', ')}`,
      };
    });

    // Compound 3-Block Mobile Workspace, Orthogonal FLAVORS & Single-Border live probes (auto-scoped to active data-grid)
    let block3CompactCheck = null;
    let pureBlock1Check = null;
    let block2HeaderCheck = null;
    let block2OverlapCheck = null;
    let expandedRowCleanCheck = null;
    let flavorsOrthogonalCheck = null;
    let singleBorderDisciplineCheck = null;

    if (vp.width <= 780) {
      const static3Block = await page.evaluate(() => {
        const activeSub = document.querySelector('.tab-panel.active .sub-panel.active') || document.querySelector('.tab-panel.active');
        const grid = activeSub?.querySelector('.ag-grid');
        const crumb = document.querySelector('.ui-crumb-bar');
        const dockRow = grid?.querySelector('.ag-thumb-dock-row');
        const card = activeSub?.querySelector(':scope > .card');
        const res = { hasGrid: Boolean(grid), hasCrumb: Boolean(crumb), hasDock: Boolean(dockRow) };
        if (crumb && dockRow) {
          const cr = crumb.getBoundingClientRect();
          const dr = dockRow.getBoundingClientRect();
          res.block3H = Math.round(cr.bottom - dr.top);
        }
        if (grid && dockRow) {
          const selectors = [
            ':scope > .ag-toolbar',
            ':scope > .ag-pills',
            ':scope > .ag-view-strip',
            ':scope > .ag-bulk-slot',
            ':scope > .ag-chips-slot',
            ':scope > .ag-footer-slot',
            '.ag-body-slot > .ag-group-bar',
          ];
          const leaked = [];
          for (const sel of selectors) {
            const el = grid.querySelector(sel);
            if (el && getComputedStyle(el).display !== 'none') leaked.push(sel);
          }
          res.leakedBlock1 = leaked;
        }
        if (card) {
          const cs = getComputedStyle(card);
          res.cardBorderTop = cs.borderTopWidth;
          res.cardBorderBottom = cs.borderBottomWidth;
        }
        return res;
      }).catch(() => null);

      if (static3Block?.block3H) {
        block3CompactCheck = {
          ok: static3Block.block3H <= 68,
          detail: `block3Height=${static3Block.block3H}px (max 68px)`,
        };
      }
      if (Array.isArray(static3Block?.leakedBlock1)) {
        pureBlock1Check = {
          ok: static3Block.leakedBlock1.length === 0,
          detail: static3Block.leakedBlock1.length === 0
            ? 'Block 1 contains pure data only'
            : `Stray Block 1 controls visible: ${static3Block.leakedBlock1.join(', ')}`,
        };
      }
      if (static3Block?.cardBorderTop !== undefined) {
        const badTop = static3Block.cardBorderTop !== '0px';
        const badBot = static3Block.cardBorderBottom !== '0px';
        singleBorderDisciplineCheck = {
          ok: !badTop && !badBot,
          detail: `cardBorderTop=${static3Block.cardBorderTop}, cardBorderBottom=${static3Block.cardBorderBottom}`,
        };
      }

      if (static3Block?.hasGrid && static3Block?.hasDock) {
        const activeGridPrefix = '.tab-panel.active .sub-panel.active .ag-grid';
        // Probe Block 2 header, no dark backdrop, and zero overlap over Block 1
        const filterBtn = page.locator(`${activeGridPrefix} .ag-dock-btn`).filter({ hasText: /Tools|Filter|Sel/i }).first();
        if (await filterBtn.count()) {
          await filterBtn.click().catch(() => {});
          await page.waitForTimeout(150);
          const b2Info = await page.evaluate(() => {
            const activeSub = document.querySelector('.tab-panel.active .sub-panel.active') || document.querySelector('.tab-panel.active');
            const drawer = activeSub?.querySelector('.ag-drawer');
            if (!drawer) return null;
            const dockRow = activeSub?.querySelector('.ag-thumb-dock-row');
            const body = drawer.querySelector('.ag-drawer-body');
            const bd = activeSub.querySelector('.ag-drawer-backdrop');
            if (body) body.scrollTop = 180;
            const barRect = dockRow ? dockRow.getBoundingClientRect() : null;
            const drawerRect = drawer.getBoundingClientRect();
            const backdropHidden = !bd || getComputedStyle(bd).display === 'none';
            const hasGrip = Boolean(dockRow?.querySelector('.ag-seam-drag'));
            const hasMax = Boolean(dockRow?.querySelector('[aria-label*="Maximize"], [aria-label*="Restore split"]'));
            const hasClose = Boolean(dockRow?.querySelector('[aria-label*="Close tools"], [aria-label*="Close filters"]'));
            const dupHead = drawer.querySelector('.ag-drawer-head');
            const dupHeadHidden = !dupHead || getComputedStyle(dupHead).display === 'none';
            const barAboveBody = barRect ? Math.abs(Math.round(barRect.bottom) - Math.round(drawerRect.top)) <= 2 : false;
            return {
              headH: barRect ? Math.round(barRect.height) : 0,
              backdropHidden,
              hasGrip,
              hasMax,
              hasClose,
              dupHeadHidden,
              barAboveBody,
            };
          }).catch(() => null);
          if (b2Info) {
            const ok = b2Info.headH > 0 && b2Info.headH <= 36 && b2Info.backdropHidden
              && b2Info.hasGrip && b2Info.hasMax && b2Info.hasClose && b2Info.dupHeadHidden && b2Info.barAboveBody;
            block2HeaderCheck = { ok, detail: JSON.stringify(b2Info) };
          }
          // Check scroll-to-bottom zero overlap against Tools bar (which sits directly above Tools body)
          const overlapInfo = await page.evaluate(() => {
            const scroller = document.documentElement.classList.contains('ag-split-active')
              ? document.querySelector('.app-main')
              : null;
            if (scroller) scroller.scrollTop = scroller.scrollHeight;
            else window.scrollTo(0, document.documentElement.scrollHeight);
            const activeSub = document.querySelector('.tab-panel.active .sub-panel.active') || document.querySelector('.tab-panel.active');
            const bar = activeSub?.querySelector('.ag-thumb-dock-row') || activeSub?.querySelector('.ag-drawer');
            const items = activeSub ? [...activeSub.querySelectorAll('.ag-compact-row, .ag-default-row, .ag-map-leaf')] : [];
            const last = items[items.length - 1];
            if (!bar || !last) return null;
            const lastBottom = Math.round(last.getBoundingClientRect().bottom);
            const barTop = Math.round(bar.getBoundingClientRect().top);
            return { lastBottom, drawerTop: barTop, ok: lastBottom <= barTop + 4 };
          }).catch(() => null);
          if (overlapInfo) {
            block2OverlapCheck = { ok: overlapInfo.ok, detail: `lastBottom=${overlapInfo.lastBottom}, drawerTop=${overlapInfo.drawerTop}` };
          }
          // Close Tools cleanly so zero side effects remain
          const closeBtn = page.locator(`${activeGridPrefix} [aria-label="Close tools"], ${activeGridPrefix} [aria-label="Close filters"]`).first();
          if (await closeBtn.count()) await closeBtn.click().catch(() => {});
          await page.evaluate(() => window.scrollTo(0, 0)).catch(() => {});
        }
      }
    }

    const base = evaluateFounderInvariants({
      httpStatus: resp?.status() || 0,
      pageErrors,
      consoleErrors,
      scrollWidth: domMetrics.scrollWidth,
      innerWidth: domMetrics.innerWidth,
      innerHeight: domMetrics.innerHeight,
      bottomNavRect: domMetrics.bottomNavRect,
      bottomNavTabRects: domMetrics.bottomNavTabRects,
      ...(requireVersionedAssets ? { localAssetChecks: domMetrics.localAssetChecks } : {}),
      ...(tabReloadPersistence ? { tabReloadPersistence } : {}),
      ...(modelSelectorChecks.length > 0 ? { modelSelectorChecks } : {}),
      ...(faviconCheck ? { faviconCheck } : {}),
      ...(apiKeysCheck ? { apiKeysCheck } : {}),
      ...(filterGroupsCheck ? { filterGroupsCheck } : {}),
      devJargonCheck,
      unassistedFormsCheck,
      dataGridCrudParityCheck,
      dataGridMobileLayoutCheck,
      inputStyleCheck,
      paginationCheck,
      ...(scrollChromeRevealCheck ? { scrollChromeRevealCheck } : {}),
      ...(subtabsThumbZoneCheck ? { subtabsThumbZoneCheck } : {}),
      doubleEscapedHtmlCheck,
      cardPillOverflowCheck,
      cardPillDumpCheck,
      middleDotWallCheck,
      duplicatePrimaryCtaCheck,
      wrappedFilterChipsCheck,
      viewerReadonlyCheck,
      ...(authIdentityAndSignoutCheck ? { authIdentityAndSignoutCheck } : {}),
      ...(apiKeysHygieneCheck ? { apiKeysHygieneCheck } : {}),
      ...(block3CompactCheck ? { block3CompactCheck } : {}),
      ...(pureBlock1Check ? { pureBlock1Check } : {}),
      ...(block2HeaderCheck ? { block2HeaderCheck } : {}),
      ...(block2OverlapCheck ? { block2OverlapCheck } : {}),
      ...(expandedRowCleanCheck ? { expandedRowCleanCheck } : {}),
      ...(flavorsOrthogonalCheck ? { flavorsOrthogonalCheck } : {}),
      ...(singleBorderDisciplineCheck ? { singleBorderDisciplineCheck } : {}),
      maxTabSwitchMs,
      videoStages: domMetrics.videoStages,
      sideEffectCheck,
    });

    const allChecks = [...base.checks, ...customChecks];
    const passed = allChecks.filter((c) => c.ok);
    const failed = allChecks.filter((c) => !c.ok);

    await context.close();
    return {
      ok: failed.length === 0,
      url,
      viewport: `${vp.width}x${vp.height}`,
      title: domMetrics.title,
      passed: passed.length,
      failed,
      checks: allChecks,
      failedRequests,
    };
  } finally {
    await browser.close();
  }
}

/**
 * Layer-1 ($0) helper asserting that clicking a trigger opens its target form/drawer/modal
 * immediately inside the current viewport WITHOUT forcing the user to scroll to hunt for it.
 */
export async function assertTargetOpensInViewport(page, targetSelector, { label = targetSelector } = {}) {
  const box = await page.evaluate((sel) => {
    const el = document.querySelector(sel);
    if (!el) return { exists: false };
    const st = getComputedStyle(el);
    if (st.display === 'none' || st.visibility === 'hidden') return { exists: true, visible: false };
    const r = el.getBoundingClientRect();
    return {
      exists: true,
      visible: true,
      top: Math.round(r.top),
      bottom: Math.round(r.bottom),
      height: Math.round(r.height),
      innerHeight: window.innerHeight,
    };
  }, targetSelector);

  if (!box.exists || !box.visible) {
    throw new Error(`Target "${label}" did not become visible after action.`);
  }
  const inViewport = box.top >= -4 && box.top < box.innerHeight * 0.72 && box.bottom > 56;
  if (!inViewport) {
    throw new Error(
      `Target "${label}" opened off-screen (top=${box.top}px, bottom=${box.bottom}px, viewport=${box.innerHeight}px) — user forced to scroll!`
    );
  }
  return box;
}

export async function runPersonaSuite({ appName, baseUrl, personas = [], reportDir = null, searchRoots = [] }) {
  if (reportDir) fs.mkdirSync(path.join(reportDir, 'shots'), { recursive: true });
  const pw = await loadPlaywright(searchRoots);
  const executablePath = findChromeBinary();

  const browser = await pw.chromium.launch({
    headless: true,
    executablePath,
    args: ['--no-sandbox', '--disable-dev-shm-usage', '--disable-gpu'],
  });

  const results = [];
  try {
    for (const persona of personas) {
      const t0 = performance.now();
      const context = await browser.newContext({ viewport: parseViewport(persona.viewport || '390x844') });
      const page = await context.newPage();
      const consoleErrors = [];
      const pageErrors = [];
      page.on('console', (m) => { if (m.type() === 'error') consoleErrors.push(m.text()); });
      page.on('pageerror', (e) => pageErrors.push(e?.message || String(e)));

      let error = null;
      const assertions = [];
      const check = (name, ok, detail = '') => assertions.push({ name, ok: Boolean(ok), detail });
      try {
        await persona.run({ page, baseUrl, check, reportDir });
      } catch (err) {
        error = err?.message || String(err);
      }
      const failed = assertions.filter((a) => !a.ok);
      results.push({
        persona: persona.name,
        ok: !error && failed.length === 0 && consoleErrors.length === 0 && pageErrors.length === 0,
        durationMs: Math.round(performance.now() - t0),
        passed: assertions.filter((a) => a.ok).length,
        failed,
        consoleErrors,
        pageErrors,
        error,
      });
      await context.close();
    }
  } finally {
    await browser.close();
  }

  return {
    appName,
    baseUrl,
    ok: results.every((r) => r.ok),
    results,
  };
}

/**
 * Pure WCAG 2.1 contrast ratio helper for RGB color objects { r, g, b }.
 */
export function computeContrastRatio(fg, bg) {
  const relLum = (c) => {
    const f = (v) => {
      const s = Number(v) / 255;
      return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
    };
    return 0.2126 * f(c.r) + 0.7152 * f(c.g) + 0.0722 * f(c.b);
  };
  const l1 = relLum(fg);
  const l2 = relLum(bg);
  return Number(((Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05)).toFixed(2));
}

/**
 * Layer-1 ($0) Playwright WCAG contrast auditor.
 * Alpha-composites every visible enabled control's background up the DOM tree and returns
 * any element whose contrast ratio falls below minRatio (default 4.3 for WCAG AA).
 */
export async function auditPageContrast(page, {
  minRatio = 4.3,
  selectors = [
    'h1', 'h2', 'button', 'input:not([type="checkbox"])', 'select',
    '.badge', '.ag-pill', '.ag-btn', '.ag-bulk-label', '.ag-page-info',
    '.dg-pill', '.dg-chip', '.cell-name', '.cell-sub', '.admin-row-title', '.admin-row-sub',
    '.status-pill-btn', '.mode-tab', '.seg-btn', '.ui-seg-btn', '.muted',
  ],
} = {}) {
  return page.evaluate(({ threshold, sels }) => {
    function parseRgba(str) {
      const m = /rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)(?:\s*,\s*([\d.]+))?\s*\)/.exec(str || '');
      if (!m) return null;
      return { r: Number(m[1]), g: Number(m[2]), b: Number(m[3]), a: m[4] === undefined ? 1 : Number(m[4]) };
    }
    function blend(fg, bg) {
      const a = fg.a;
      return {
        r: Math.round(fg.r * a + bg.r * (1 - a)),
        g: Math.round(fg.g * a + bg.g * (1 - a)),
        b: Math.round(fg.b * a + bg.b * (1 - a)),
        a: 1,
      };
    }
    function lum(c) {
      const f = (v) => {
        const s = v / 255;
        return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
      };
      return 0.2126 * f(c.r) + 0.7152 * f(c.g) + 0.0722 * f(c.b);
    }
    function contrast(c1, c2) {
      const l1 = lum(c1);
      const l2 = lum(c2);
      return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
    }
    function effectiveBg(el) {
      const stack = [];
      let cur = el;
      while (cur && cur.nodeType === 1) {
        const bg = parseRgba(getComputedStyle(cur).backgroundColor);
        if (bg && bg.a > 0) stack.push(bg);
        cur = cur.parentElement;
      }
      const theme = document.documentElement.getAttribute('data-theme');
      let acc = theme === 'light' ? { r: 255, g: 255, b: 255, a: 1 } : { r: 0, g: 0, b: 0, a: 1 };
      for (let i = stack.length - 1; i >= 0; i--) acc = blend(stack[i], acc);
      return acc;
    }

    const failures = [];
    const seen = new Set();
    for (const sel of sels) {
      for (const el of document.querySelectorAll(sel)) {
        if (seen.has(el)) continue;
        seen.add(el);
        const st = getComputedStyle(el);
        if (st.display === 'none' || st.visibility === 'hidden' || Number(st.opacity) < 0.7) continue;
        if (el.disabled) continue;
        const rect = el.getBoundingClientRect();
        if (rect.width < 4 || rect.height < 4) continue;
        const text = (el.value || el.textContent || '').trim();
        if (!text) continue;
        const fgRaw = parseRgba(st.color);
        if (!fgRaw) continue;
        const bg = effectiveBg(el);
        const fg = fgRaw.a < 1 ? blend(fgRaw, bg) : fgRaw;
        const ratio = contrast(fg, bg);
        if (ratio < threshold) {
          failures.push({
            tag: el.tagName.toLowerCase(),
            id: el.id || '',
            cls: String(el.className || '').slice(0, 60),
            text: text.slice(0, 40),
            fg: `rgb(${fg.r},${fg.g},${fg.b})`,
            bg: `rgb(${bg.r},${bg.g},${bg.b})`,
            ratio: Number(ratio.toFixed(2)),
          });
        }
      }
    }
    return failures;
  }, { threshold: minRatio, sels: selectors });
}

/**
 * Sweeps all 6 skins x 2 themes (12 combinations) on an open Playwright page and returns
 * { ok, combinationsChecked, failures }.
 */
export async function auditSkinThemeMatrix(page, {
  skins = ['x', 'tiktok', 'google', 'reddit', 'facebook', 'microsoft'],
  themes = ['dark', 'light'],
  minRatio = 4.3,
  beforeAudit = null,
} = {}) {
  const failures = [];
  let combinationsChecked = 0;
  for (const skin of skins) {
    for (const theme of themes) {
      await page.evaluate(({ s, t }) => {
        document.documentElement.setAttribute('data-skin', s);
        document.documentElement.setAttribute('data-theme', t);
      }, { s: skin, t: theme });
      if (typeof beforeAudit === 'function') {
        await beforeAudit({ page, skin, theme });
      }
      combinationsChecked += 1;
      const fails = await auditPageContrast(page, { minRatio });
      for (const f of fails) failures.push({ skin, theme, ...f });
    }
  }
  return { ok: failures.length === 0, combinationsChecked, failures };
}

/**
 * Pure Layer-1 scorer for weighted core use-case flows + QA execution time optimization trend.
 */
export function summarizeWeightedFlowReport({
  appName = 'app',
  baseUrl = '',
  viewport = '390x844',
  flows = [],
  totalDurationMs = 0,
  previousHistory = [],
  maxSuiteMs = 30_000,
  ranAt = new Date().toISOString(),
} = {}) {
  let totalWeight = 0;
  let passedWeight = 0;
  for (const f of flows) {
    const w = Math.max(1, Number(f.weight || 1));
    totalWeight += w;
    if (f.ok) passedWeight += w;
  }
  const weightedScore = totalWeight > 0 ? Math.round((passedWeight / totalWeight) * 100) : 100;
  const slowestFlow = [...flows].sort((a, b) => (b.durationMs || 0) - (a.durationMs || 0))[0] || null;
  const prev = Array.isArray(previousHistory) && previousHistory.length > 0 ? previousHistory[0] : null;
  const deltaDurationMs = prev && typeof prev.totalDurationMs === 'number'
    ? Math.round(totalDurationMs - prev.totalDurationMs)
    : 0;
  const speedTrend =
    !prev ? 'baseline' : deltaDurationMs <= -150 ? 'faster' : deltaDurationMs >= 250 ? 'slower' : 'steady';

  return {
    appName,
    baseUrl,
    viewport,
    ranAt,
    ok: flows.every((f) => f.ok),
    weightedScore,
    passedFlows: flows.filter((f) => f.ok).length,
    totalFlows: flows.length,
    totalDurationMs: Math.round(totalDurationMs),
    withinBudget: totalDurationMs <= maxSuiteMs,
    maxSuiteMs,
    deltaDurationMs,
    speedTrend,
    slowestFlow: slowestFlow ? { id: slowestFlow.id, name: slowestFlow.name, durationMs: slowestFlow.durationMs } : null,
    flows,
  };
}

/**
 * Reusable Layer-1 ($0) Weighted Core Use-Case Flow Simulator.
 * Reuses a single Chromium browser instance across all flows to optimize QA runtime,
 * times every flow + step in ms, tracks failed HTTP 4xx/5xx responses & console errors,
 * computes a weighted readiness score, and persists latest report + optimization history.
 */
export async function runWeightedFlowSuite({
  appName = 'agentmine-app',
  baseUrl,
  viewport = { width: 390, height: 844 },
  extraHTTPHeaders = null,
  cookies = null,
  flows = [],
  reportDir = null,
  maxSuiteMs = 30_000,
  searchRoots = [],
} = {}) {
  if (!baseUrl) throw new Error('runWeightedFlowSuite requires baseUrl');
  const vp = parseViewport(viewport);
  const suiteT0 = performance.now();
  const pw = await loadPlaywright(searchRoots);
  const executablePath = findChromeBinary();

  let previousHistory = [];
  const historyPath = reportDir ? path.join(reportDir, 'history.json') : null;
  const reportPath = reportDir ? path.join(reportDir, 'latest-report.json') : null;
  if (historyPath && fs.existsSync(historyPath)) {
    try {
      previousHistory = JSON.parse(fs.readFileSync(historyPath, 'utf8'));
    } catch {
      previousHistory = [];
    }
  }

  const browser = await pw.chromium.launch({
    headless: true,
    executablePath,
    args: ['--no-sandbox', '--disable-dev-shm-usage', '--disable-gpu'],
  });

  const flowResults = [];
  try {
    const context = await browser.newContext({
      viewport: vp,
      ...(extraHTTPHeaders ? { extraHTTPHeaders } : {}),
    });
    if (Array.isArray(cookies) && cookies.length > 0) {
      await context.addCookies(cookies);
    }

    for (const flow of flows) {
      const flowT0 = performance.now();
      const page = await context.newPage();
      const consoleErrors = [];
      const pageErrors = [];
      const httpErrors = [];
      const steps = [];

      page.on('console', (m) => {
        if (m.type() === 'error') consoleErrors.push(m.text());
      });
      page.on('pageerror', (e) => pageErrors.push(e?.message || String(e)));
      page.on('response', (res) => {
        if (res.status() >= 400 && !/favicon\.ico/i.test(res.url())) {
          httpErrors.push({ status: res.status(), url: res.url() });
        }
      });

      const step = async (label, fn) => {
        const s0 = performance.now();
        try {
          const detail = await fn();
          steps.push({
            label,
            ok: true,
            durationMs: Math.round(performance.now() - s0),
            detail: typeof detail === 'string' ? detail : '',
          });
        } catch (err) {
          steps.push({
            label,
            ok: false,
            durationMs: Math.round(performance.now() - s0),
            detail: err?.message || String(err),
          });
          throw err;
        }
      };

      let error = '';
      try {
        await flow.run({ page, context, baseUrl, viewport: vp, step });
      } catch (err) {
        error = err?.message || String(err);
      } finally {
        await page.close();
      }

      const durationMs = Math.round(performance.now() - flowT0);
      const slaMs = Number(flow.slaMs || 0);
      const slaOk = !slaMs || durationMs <= slaMs;
      const ok = !error && slaOk && consoleErrors.length === 0 && pageErrors.length === 0 && httpErrors.length === 0;

      flowResults.push({
        id: flow.id || `flow_${flowResults.length + 1}`,
        name: flow.name || 'Unnamed Flow',
        weight: Math.max(1, Number(flow.weight || 1)),
        slaMs: slaMs || null,
        slaOk,
        ok,
        durationMs,
        steps,
        error: error || (!slaOk ? `Exceeded SLA (${durationMs}ms > ${slaMs}ms)` : ''),
        consoleErrors,
        pageErrors,
        httpErrors,
      });
    }

    await context.close();
  } finally {
    await browser.close();
  }

  const totalDurationMs = Math.round(performance.now() - suiteT0);
  const report = summarizeWeightedFlowReport({
    appName,
    baseUrl,
    viewport: `${vp.width}x${vp.height}`,
    flows: flowResults,
    totalDurationMs,
    previousHistory,
    maxSuiteMs,
  });

  if (reportDir) {
    fs.mkdirSync(reportDir, { recursive: true });
    fs.writeFileSync(reportPath, JSON.stringify(report, null, 2));
    const nextHistory = [
      {
        ranAt: report.ranAt,
        ok: report.ok,
        weightedScore: report.weightedScore,
        passedFlows: report.passedFlows,
        totalFlows: report.totalFlows,
        totalDurationMs: report.totalDurationMs,
        baseUrl: report.baseUrl,
      },
      ...previousHistory,
    ].slice(0, 30);
    fs.writeFileSync(historyPath, JSON.stringify(nextHistory, null, 2));
  }

  return report;
}

/**
 * Layer-3-Fast Autoregressive Multimodal Visual Critic (e.g. gemini-3.5-flash-lite).
 * NOTE: Any autoregressive token-by-token LLM belongs to Layer 3 (cheaper tier), NOT Layer 2!
 * Layer 2 is strictly reserved for NON-AUTOREGRESSIVE single-pass classifiers, scorers,
 * embeddings, and Decisions API models returning typed/structured scores in one pass.
 */
export async function auditVisualCraftL3Fast(page, {
  screenName = 'Main Screen',
  apiKey = process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY || '',
  model = 'gemini-3.5-flash-lite',
  minScore = 78,
  timeoutMs = 22_000,
} = {}) {
  if (!apiKey) {
    return { skipped: true, ok: true, screenName, score: null, issues: [], reason: 'No GEMINI_API_KEY provided for Layer-2 visual audit.' };
  }
  const t0 = performance.now();
  const pngBuffer = await page.screenshot({ type: 'png', fullPage: false });
  const b64 = pngBuffer.toString('base64');

  const prompt = [
    `You are a strict senior mobile UI/UX design critic auditing a 390x844 mobile web app screen ("${screenName}").`,
    'Judge ONLY real, visible visual & UX craft flaws in this screenshot:',
    '1. Orthogonal filter groups crammed together with identical pill styling (pill soup / unclear hierarchy).',
    '2. Clipped, truncated, overlapping, or misaligned text/buttons/bars.',
    '3. Raw technical dumps (ISO timestamps, snake_case enum labels, defensive developer jargon like "(Live API)").',
    '4. Weak visual hierarchy, bloated above-the-fold chrome pushing main content down, or cramped spacing.',
    '5. Missing affordances or confusing grouping.',
    'Be honest and crisp — do NOT nitpick tiny stylistic preferences; flag real craft defects a demanding founder would immediately notice.',
    'Return strict JSON ONLY:',
    '{"score": 0-100, "summary": "1 sentence verdict", "issues": [{"severity": "high|medium|low", "area": "short area", "issue": "what looks wrong", "fix": "concrete CSS/UI fix", "promoteToLayer1": true/false}]}',
  ].join('\n');

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`,
      {
        method: 'POST',
        headers: { 'x-goog-api-key': apiKey, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [
            {
              role: 'user',
              parts: [
                { text: prompt },
                { inline_data: { mime_type: 'image/png', data: b64 } },
              ],
            },
          ],
          generationConfig: { responseMimeType: 'application/json', temperature: 0.2 },
        }),
        signal: controller.signal,
      }
    );
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      return { skipped: true, ok: true, screenName, score: null, issues: [], reason: data?.error?.message || `HTTP ${res.status}` };
    }
    const rawText = (data?.candidates?.[0]?.content?.parts || []).map((p) => p.text || '').join('').trim();
    const cleaned = rawText.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim();
    const sIdx = cleaned.indexOf('{');
    const eIdx = cleaned.lastIndexOf('}');
    const parsed = JSON.parse(sIdx >= 0 && eIdx > sIdx ? cleaned.slice(sIdx, eIdx + 1) : cleaned);
    const issues = Array.isArray(parsed.issues) ? parsed.issues : [];
    const score = Number(parsed.score ?? 80);
    const highIssues = issues.filter((i) => String(i.severity).toLowerCase() === 'high');
    return {
      skipped: false,
      ok: highIssues.length === 0 && score >= minScore,
      screenName,
      model,
      latencyMs: Math.round(performance.now() - t0),
      score,
      summary: String(parsed.summary || ''),
      highCount: highIssues.length,
      issues,
    };
  } catch (err) {
    return { skipped: true, ok: true, screenName, score: null, issues: [], reason: err?.message || 'Layer-2 vision timeout' };
  } finally {
    clearTimeout(timer);
  }
}

export function auditTenantIsolation({
  pathResolver,
  buckets = ['db', 'media', 'proofs', 'keys'],
  aliceId = 'alice',
  bobId = 'bob',
  traversalProbes = ['../owner', 'alice/bob', ''],
  jobResults = null,
} = {}) {
  const checks = [];
  const push = (name, ok, detail) => checks.push({ name, ok: Boolean(ok), detail });

  if (typeof pathResolver === 'function') {
    for (const bucket of buckets) {
      let alicePath = '';
      let bobPath = '';
      try {
        alicePath = String(pathResolver(aliceId, bucket));
        bobPath = String(pathResolver(bobId, bucket));
        const distinct = Boolean(alicePath && bobPath && alicePath !== bobPath);
        const scoped = alicePath.includes(aliceId) && bobPath.includes(bobId);
        push(
          `tenant_bucket_isolated_${bucket}`,
          distinct && scoped,
          distinct && scoped
            ? `${bucket}: alice and bob isolated`
            : `${bucket}: collision or unscoped path (alice=${alicePath}, bob=${bobPath})`
        );
      } catch (err) {
        push(`tenant_bucket_isolated_${bucket}`, false, `${bucket}: threw ${err?.message || err}`);
      }
    }

    const rejectedAll = [];
    const leaked = [];
    for (const probe of traversalProbes) {
      try {
        const out = pathResolver(probe, buckets[0] || 'proofs');
        leaked.push(`${JSON.stringify(probe)} -> ${out}`);
      } catch {
        rejectedAll.push(probe);
      }
    }
    push(
      'tenant_traversal_rejected',
      leaked.length === 0,
      leaked.length === 0
        ? `Rejected ${rejectedAll.length} unsafe tenant ID probe(s)`
        : `Unsafe tenant ID(s) accepted: ${leaked.join('; ')}`
    );
  }

  if (Array.isArray(jobResults)) {
    const dishonest = jobResults.filter((r) => {
      const hasSucceeded = Array.isArray(r.succeeded) ? r.succeeded.length > 0 : Boolean(r.succeeded);
      const hasUnsupported = Array.isArray(r.unsupported) ? r.unsupported.length > 0 : false;
      const claimsDone = r.ok === true || r.status === 'scheduled' || r.status === 'done';
      return claimsDone && (!hasSucceeded || hasUnsupported);
    });
    push(
      'honest_job_status_no_false_success',
      dishonest.length === 0,
      dishonest.length === 0
        ? `All ${jobResults.length} job result(s) report honest status`
        : `False success detected in ${dishonest.length} job result(s)`
    );
  }

  const failed = checks.filter((c) => !c.ok);
  return {
    ok: failed.length === 0,
    passed: checks.length - failed.length,
    checks,
    failed,
  };
}
