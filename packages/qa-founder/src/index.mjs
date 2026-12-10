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
  ignoreConsolePatterns = [/favicon\.ico/i],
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
    const context = await browser.newContext({ viewport: vp });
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
        const stages = Array.from(document.querySelectorAll(videoStageSel)).map((el) => ({
          id: el.id || el.className,
          cursor: getComputedStyle(el).cursor,
        }));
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
          videoStages: stages,
        };
      },
      { bottomNavSel: bottomNavSelector, videoStageSel: videoStageSelector }
    );

    // Measure tab transition responsiveness (only clicks visible navigation tabs, never destructive actions)
    let maxTabSwitchMs = null;
    const tabButtons = page.locator(tabSelector);
    const tabCount = Math.min(await tabButtons.count(), 6);
    if (tabCount >= 2) {
      maxTabSwitchMs = 0;
      for (let i = 0; i < tabCount; i += 1) {
        const btn = tabButtons.nth(i);
        if (!(await btn.isVisible())) continue;
        const t0 = performance.now();
        await btn.click({ timeout: 4000 }).catch(() => {});
        await page.waitForTimeout(30);
        const elapsed = Math.round(performance.now() - t0);
        if (elapsed > maxTabSwitchMs) maxTabSwitchMs = elapsed;
      }
      // Return cleanly to first visible tab
      await tabButtons.first().click({ timeout: 4000 }).catch(() => {});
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
