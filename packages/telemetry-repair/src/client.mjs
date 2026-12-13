/**
 * @agentmine/telemetry-repair — Browser / Extension Modular Client
 *
 * Ultra-lightweight, zero-dependency Layer-1 ($0) telemetry, resource monitor,
 * and UX friction detector. Designed to be wrapped behind a build-time flag
 * (e.g. `if (__ENABLE_TELEMETRY__)`) so esbuild dead-code-eliminates 100% of it
 * for Chrome Web Store production builds.
 */

export const TELEMETRY_CATEGORIES = /* @__PURE__ */ Object.freeze({
  RUNTIME_ERROR: 'runtime_error',
  NETWORK_RPC_ERROR: 'network_rpc_error',
  RESOURCE_PRESSURE: 'resource_pressure',
  TAB_EVICTION: 'tab_eviction',
  UX_RAGE_CLICK: 'ux_rage_click',
  UX_DEAD_CLICK: 'ux_dead_click',
  UX_SLOW_FLOW: 'ux_slow_flow',
});

const SECRET_PATTERNS = [
  /\babb_(?:usr|agt|ext)_[a-zA-Z0-9_-]{8,120}\b/g,
  /\bam_ses_[a-zA-Z0-9._-]{8,160}\b/g,
  /\bBearer\s+[a-zA-Z0-9._-]{8,200}\b/gi,
  /\bsk-[a-zA-Z0-9_-]{16,120}\b/g,
  /\bAIza[a-zA-Z0-9_-]{20,80}\b/g,
  /\b[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}\b/g,
];

export function redactTelemetryText(input, maxLen = 280) {
  let str = String(input ?? '');
  for (const re of SECRET_PATTERNS) {
    str = str.replace(re, '[REDACTED]');
  }
  return str.slice(0, maxLen);
}

export function sanitizeTelemetryEvent(raw = {}) {
  const category = Object.values(TELEMETRY_CATEGORIES).includes(raw.category)
    ? raw.category
    : TELEMETRY_CATEGORIES.RUNTIME_ERROR;
  const meta = {};
  if (raw.meta && typeof raw.meta === 'object') {
    for (const [k, v] of Object.entries(raw.meta).slice(0, 16)) {
      if (v === null || v === undefined) continue;
      if (typeof v === 'number' || typeof v === 'boolean') meta[k] = v;
      else meta[k] = redactTelemetryText(v, 180);
    }
  }
  return {
    id: raw.id || `tel_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`,
    ts: raw.ts || new Date().toISOString(),
    app: redactTelemetryText(raw.app || 'unknown', 48),
    version: redactTelemetryText(raw.version || '0.0.0', 24),
    category,
    severity: ['info', 'warn', 'error', 'critical'].includes(raw.severity) ? raw.severity : 'warn',
    message: redactTelemetryText(raw.message || '', 260),
    target: redactTelemetryText(raw.target || '', 120),
    route: redactTelemetryText(raw.route || '', 120),
    platform: redactTelemetryText(raw.platform || '', 64),
    meta,
  };
}

export function detectBrowserPlatform(uaInput = '', platformOs = '') {
  const ua = String(uaInput || (typeof navigator !== 'undefined' ? navigator.userAgent : '') || '');
  const osHint = String(platformOs || '').toLowerCase();
  const isAndroid = osHint === 'android' || /Android/i.test(ua);
  const isIOS = /iPhone|iPad|iPod/i.test(ua);
  const isMobile = isAndroid || isIOS || /Mobile/i.test(ua);

  let browser = 'Chromium';
  if (/Quetta/i.test(ua)) browser = 'Quetta';
  else if (/Kiwi/i.test(ua)) browser = 'Kiwi';
  else if (/Lemur/i.test(ua)) browser = 'Lemur';
  else if (/Mises/i.test(ua)) browser = 'Mises';
  else if (/EdgA|Edg\//i.test(ua)) browser = 'Edge';
  else if (/Firefox/i.test(ua)) browser = 'Firefox';
  else if (/Chrome/i.test(ua)) browser = 'Chrome';

  const os = isAndroid ? 'Android' : isIOS ? 'iOS' : /Mac OS X|Macintosh/i.test(ua) ? 'macOS' : /Windows/i.test(ua) ? 'Windows' : 'Linux';
  const label = `${os} ${browser}${isMobile ? ' (Mobile)' : ''}`;
  return { os, browser, isAndroid, isMobile, label };
}

export function collectResourceSnapshot({ doc = typeof document !== 'undefined' ? document : null, perf = typeof performance !== 'undefined' ? performance : null } = {}) {
  let domTotal = 0;
  let domHidden = 0;
  if (doc?.querySelectorAll) {
    const all = doc.querySelectorAll('*');
    domTotal = all.length;
    for (let i = 0; i < all.length; i += 1) {
      if (all[i].classList?.contains('hidden') || all[i].offsetParent === null) {
        domHidden += 1;
      }
    }
  }
  const mem = perf?.memory;
  const heapUsedMB = mem ? Math.round((mem.usedJSHeapSize / 1048576) * 100) / 100 : null;
  const heapTotalMB = mem ? Math.round((mem.totalJSHeapSize / 1048576) * 100) / 100 : null;
  const heapLimitMB = mem ? Math.round((mem.jsHeapSizeLimit / 1048576) * 100) / 100 : null;
  return {
    ts: new Date().toISOString(),
    domTotal,
    domHidden,
    domVisible: Math.max(0, domTotal - domHidden),
    heapUsedMB,
    heapTotalMB,
    heapLimitMB,
  };
}

function describeElement(el) {
  if (!el || el.nodeType !== 1) return '';
  const tag = el.tagName.toLowerCase();
  const id = el.id ? `#${el.id}` : '';
  const text = (el.getAttribute('aria-label') || el.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 40);
  return `${tag}${id}${text ? `("${text}")` : ''}`;
}

/**
 * Creates a lightweight modular telemetry & UX friction collector.
 * Stores bounded events locally and batches flushes to an optional remote endpoint.
 */
export function createTelemetryClient({
  app = 'agentmine-app',
  version = '1.0.0',
  storageKey = 'am_telemetry_buf_v1',
  maxEvents = 80,
  flushUrl = '',
  getAuthHeaders = null,
  getRoute = () => (typeof location !== 'undefined' ? location.pathname : ''),
  platformOs = '',
  enableUxFriction = true,
  enableEvictionCheck = true,
  autoFlushIntervalMs = 0, // 0 = event-driven / manual flush (zero idle timer drain on Android!)
  onEvent = null,
} = {}) {
  const platform = detectBrowserPlatform('', platformOs);
  let events = [];
  let destroyed = false;
  let flushPending = false;
  let flushTimer = null;
  let flowStartAt = Date.now();
  let flowClicks = 0;
  let lastMutationAt = 0;
  let lastNetworkAt = 0;
  const recentClicks = []; // [{ key, ts }]
  const cleanups = [];

  function loadBuffered() {
    try {
      const raw = typeof localStorage !== 'undefined' ? localStorage.getItem(storageKey) : null;
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) events = parsed.slice(0, maxEvents);
      }
    } catch {}
  }

  function persistBuffered() {
    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.setItem(storageKey, JSON.stringify(events.slice(0, maxEvents)));
      }
    } catch {}
  }

  function record(raw) {
    if (destroyed) return null;
    const ev = sanitizeTelemetryEvent({
      ...raw,
      app,
      version,
      route: raw.route || getRoute(),
      platform: raw.platform || platform.label,
    });
    events.unshift(ev);
    if (events.length > maxEvents) events.length = maxEvents;
    persistBuffered();
    try {
      onEvent?.(ev, events);
    } catch {}
    if (flushUrl && (ev.severity === 'error' || ev.severity === 'critical')) {
      scheduleFlush(1800);
    }
    return ev;
  }

  function scheduleFlush(delayMs = 2000) {
    if (!flushUrl || destroyed || flushTimer) return;
    flushTimer = setTimeout(() => {
      flushTimer = null;
      flush().catch(() => {});
    }, delayMs);
  }

  async function flush({ customUrl = '' } = {}) {
    const targetUrl = customUrl || flushUrl;
    if (!targetUrl || flushPending || events.length === 0) {
      return { ok: true, sent: 0 };
    }
    const unsent = events.filter((e) => !e._sent).slice(0, 30);
    if (unsent.length === 0) return { ok: true, sent: 0 };
    flushPending = true;
    try {
      const headers = {
        'Content-Type': 'application/json',
        ...(typeof getAuthHeaders === 'function' ? await getAuthHeaders() : {}),
      };
      const res = await fetch(targetUrl, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          app,
          version,
          platform: platform.label,
          resources: collectResourceSnapshot(),
          events: unsent.map(({ _sent, ...clean }) => clean),
        }),
      });
      if (!res.ok) return { ok: false, status: res.status, sent: 0 };
      const sentIds = new Set(unsent.map((e) => e.id));
      for (const e of events) {
        if (sentIds.has(e.id)) e._sent = true;
      }
      persistBuffered();
      return { ok: true, sent: unsent.length };
    } catch (err) {
      return { ok: false, error: err?.message || String(err), sent: 0 };
    } finally {
      flushPending = false;
    }
  }

  function markFlowCompleted() {
    flowStartAt = Date.now();
    flowClicks = 0;
  }

  function markNetworkActivity() {
    lastNetworkAt = Date.now();
  }

  function clear() {
    events = [];
    persistBuffered();
  }

  loadBuffered();

  // Detect unexpected tab reload / eviction (e.g., Android Quetta LMK killing tab while open)
  if (enableEvictionCheck && typeof sessionStorage !== 'undefined' && typeof window !== 'undefined') {
    try {
      const evKey = `${storageKey}_alive`;
      const prev = sessionStorage.getItem(evKey);
      const navEntry = typeof performance !== 'undefined' && performance.getEntriesByType?.('navigation')?.[0];
      const navType = navEntry?.type || '';
      if (prev && navType !== 'reload') {
        const prevObj = JSON.parse(prev);
        if (prevObj?.active && Date.now() - Number(prevObj.ts || 0) > 3000) {
          record({
            category: TELEMETRY_CATEGORIES.TAB_EVICTION,
            severity: 'warn',
            message: 'Page or extension view was evicted by the browser and reloaded on tab switch.',
            meta: {
              prevRoute: prevObj.route || '',
              navType: navType || 'unknown',
              elapsedSec: Math.round((Date.now() - Number(prevObj.ts || 0)) / 1000),
            },
          });
        }
      }
      const writeAlive = (active) => {
        try {
          sessionStorage.setItem(evKey, JSON.stringify({ active, ts: Date.now(), route: getRoute() }));
        } catch {}
      };
      writeAlive(true);
      const onPageHide = () => writeAlive(true);
      window.addEventListener('pagehide', onPageHide, { passive: true });
      cleanups.push(() => window.removeEventListener('pagehide', onPageHide));
    } catch {}
  }

  // Global JS error & unhandled rejection listeners
  if (typeof window !== 'undefined' && window.addEventListener) {
    const onErr = (ev) => {
      record({
        category: TELEMETRY_CATEGORIES.RUNTIME_ERROR,
        severity: 'error',
        message: ev?.message || ev?.error?.message || 'Uncaught script error',
        target: ev?.filename ? `${ev.filename.split('/').pop()}:${ev.lineno || 0}` : '',
      });
    };
    const onRej = (ev) => {
      const reason = ev?.reason;
      record({
        category: TELEMETRY_CATEGORIES.RUNTIME_ERROR,
        severity: 'error',
        message: reason?.message || String(reason || 'Unhandled promise rejection'),
        target: reason?.code || 'promise',
      });
    };
    window.addEventListener('error', onErr);
    window.addEventListener('unhandledrejection', onRej);
    cleanups.push(() => {
      window.removeEventListener('error', onErr);
      window.removeEventListener('unhandledrejection', onRej);
    });
  }

  // Layer-1 UX Friction Detection: Rage Clicks, Dead Clicks, Slow Flows (zero polling!)
  if (enableUxFriction && typeof document !== 'undefined' && document.addEventListener) {
    let obs = null;
    if (typeof MutationObserver === 'function' && document.body) {
      obs = new MutationObserver(() => {
        lastMutationAt = Date.now();
      });
      obs.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['class', 'hidden', 'aria-expanded', 'aria-pressed'] });
      cleanups.push(() => obs.disconnect());
    }

    const onClick = (ev) => {
      const target = ev.target?.closest?.('button, a, [role="button"], summary') || ev.target;
      const desc = describeElement(target);
      if (!desc) return;
      const now = Date.now();

      // 1. Rage-click detection (>= 3 clicks on same target within 1500ms)
      recentClicks.push({ key: desc, ts: now });
      while (recentClicks.length > 0 && now - recentClicks[0].ts > 1500) {
        recentClicks.shift();
      }
      const sameCount = recentClicks.filter((c) => c.key === desc).length;
      if (sameCount === 3) {
        record({
          category: TELEMETRY_CATEGORIES.UX_RAGE_CLICK,
          severity: 'warn',
          message: `User rage-clicked ${desc} (${sameCount}x in 1.5s)`,
          target: desc,
          meta: { clicks: sameCount },
        });
      }

      // 2. Dead-click detection (interactive button/link with 0 DOM change & 0 network activity within 800ms)
      if (target && target.matches?.('button:not(:disabled), a[href], [role="button"]')) {
        const clickTs = now;
        const t = setTimeout(() => {
          if (destroyed) return;
          if (lastMutationAt < clickTs && lastNetworkAt < clickTs) {
            record({
              category: TELEMETRY_CATEGORIES.UX_DEAD_CLICK,
              severity: 'warn',
              message: `Dead click detected on ${desc} (no UI or network response within 800ms)`,
              target: desc,
            });
          }
        }, 800);
        cleanups.push(() => clearTimeout(t));
      }

      // 3. Slow / high-effort flow detection (>= 14 clicks or >= 45s without completing flow)
      flowClicks += 1;
      const elapsedSec = Math.round((now - flowStartAt) / 1000);
      if (flowClicks === 14 || (flowClicks >= 6 && elapsedSec >= 45)) {
        record({
          category: TELEMETRY_CATEGORIES.UX_SLOW_FLOW,
          severity: 'info',
          message: `High-friction interaction flow (${flowClicks} clicks over ${elapsedSec}s)`,
          target: desc,
          meta: { clicks: flowClicks, elapsedSec },
        });
        flowStartAt = now;
        flowClicks = 0;
      }
    };

    document.addEventListener('click', onClick, true);
    cleanups.push(() => document.removeEventListener('click', onClick, true));
  }

  let autoTimer = null;
  if (autoFlushIntervalMs > 0 && flushUrl) {
    autoTimer = setInterval(() => flush().catch(() => {}), autoFlushIntervalMs);
    cleanups.push(() => clearInterval(autoTimer));
  }

  return {
    platform,
    record,
    recordError(message, meta = {}) {
      return record({ category: TELEMETRY_CATEGORIES.RUNTIME_ERROR, severity: 'error', message, ...meta });
    },
    recordRpcError(method, error, status = 0) {
      return record({
        category: TELEMETRY_CATEGORIES.NETWORK_RPC_ERROR,
        severity: 'error',
        message: `${method}: ${error}`,
        target: method,
        meta: { status },
      });
    },
    markFlowCompleted,
    markNetworkActivity,
    snapshotResources: () => collectResourceSnapshot(),
    getEvents: () => events.slice(),
    flush,
    clear,
    destroy() {
      destroyed = true;
      if (flushTimer) clearTimeout(flushTimer);
      for (const fn of cleanups) {
        try { fn(); } catch {}
      }
    },
  };
}
