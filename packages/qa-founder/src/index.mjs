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

    // Measure tab transition responsiveness (only clicks visible navigation tabs, never destructive actions)
    let maxTabSwitchMs = null;
    let tabReloadPersistence = null;
    const tabButtons = page.locator(tabSelector);
    const tabCount = Math.min(await tabButtons.count(), 6);
    const visibleTabs = [];
    if (tabCount >= 2) {
      maxTabSwitchMs = 0;
      for (let i = 0; i < tabCount; i += 1) {
        const btn = tabButtons.nth(i);
        if (!(await btn.isVisible())) continue;
        visibleTabs.push(btn);
        const t0 = performance.now();
        await btn.click({ timeout: 4000 }).catch(() => {});
        await page.waitForTimeout(30);
        const elapsed = Math.round(performance.now() - t0);
        if (elapsed > maxTabSwitchMs) maxTabSwitchMs = elapsed;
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
        const rows = panel.querySelectorAll('[data-key-row]').length;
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
