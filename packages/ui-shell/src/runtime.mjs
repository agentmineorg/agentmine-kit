/**
 * @agentmine/ui-shell — Layer-1 ($0) Adaptive Theme, Multi-Skin, Thumb-Arc Hand & Scroll-Chrome Engine
 */

export const VALID_SKINS = Object.freeze(['x', 'tiktok', 'google', 'reddit', 'facebook', 'microsoft']);
export const VALID_THEMES = Object.freeze(['dark', 'light']);
export const VALID_HANDS = Object.freeze(['right', 'left']);

export const SKIN_META = Object.freeze([
  { id: 'x', label: 'X' },
  { id: 'tiktok', label: 'TikTok' },
  { id: 'google', label: 'Google' },
  { id: 'reddit', label: 'Reddit' },
  { id: 'facebook', label: 'Facebook' },
  { id: 'microsoft', label: 'Microsoft' },
]);

export const DEFAULT_PREFS = Object.freeze({
  skin: 'x',
  theme: 'dark',
  hand: 'right',
});

export function normalizePrefs(input = {}) {
  return {
    skin: VALID_SKINS.includes(input.skin) ? input.skin : DEFAULT_PREFS.skin,
    theme: VALID_THEMES.includes(input.theme) ? input.theme : DEFAULT_PREFS.theme,
    hand: VALID_HANDS.includes(input.hand) ? input.hand : DEFAULT_PREFS.hand,
  };
}

export const UI_COOKIE_NAME = 'am_ui';

function readCookieUiPrefs(doc = globalThis.document) {
  try {
    const raw = String(doc?.cookie || '');
    const m = /(?:^|;\s*)am_ui=([^;]+)/.exec(raw);
    if (!m) return null;
    const [theme, skin, hand] = decodeURIComponent(m[1]).split('|');
    if (!VALID_THEMES.includes(theme) && !VALID_SKINS.includes(skin)) return null;
    return normalizePrefs({ theme, skin, hand });
  } catch {
    return null;
  }
}

function writeCookieUiPrefs(clean, doc = globalThis.document, loc = globalThis.location) {
  try {
    if (!doc) return;
    const host = String(loc?.hostname || '').toLowerCase();
    const isAgentMine = host === 'agentmine.org' || host.endsWith('.agentmine.org');
    const val = encodeURIComponent(`${clean.theme}|${clean.skin}|${clean.hand}`);
    const parts = [`${UI_COOKIE_NAME}=${val}`, 'Path=/', 'SameSite=Lax', 'Max-Age=31536000'];
    if (isAgentMine) {
      parts.push('Domain=.agentmine.org');
      parts.push('Secure');
    }
    doc.cookie = parts.join('; ');
  } catch {}
}

function readQueryUiPrefs(loc = globalThis.location, hist = globalThis.history) {
  try {
    if (!loc?.search) return null;
    const params = new URLSearchParams(loc.search);
    const raw = params.get('ui');
    if (!raw) return null;
    const [theme, skin, hand] = raw.split(',');
    const parsed = normalizePrefs({ theme, skin, hand });
    params.delete('ui');
    const cleanSearch = params.toString();
    const cleanUrl = loc.pathname + (cleanSearch ? `?${cleanSearch}` : '') + (loc.hash || '');
    if (hist?.replaceState) hist.replaceState(null, '', cleanUrl);
    return parsed;
  } catch {
    return null;
  }
}

export function buildUiQueryParam(prefs = null) {
  const p = prefs ? normalizePrefs(prefs) : loadUiPrefs();
  return `${p.theme},${p.skin},${p.hand}`;
}

export function loadUiPrefs(storageKey = 'agentmine_ui_prefs_v1', storage = globalThis.localStorage) {
  const fromQuery = readQueryUiPrefs();
  if (fromQuery) {
    saveUiPrefs(fromQuery, storageKey, storage);
    return fromQuery;
  }
  const fromCookie = readCookieUiPrefs();
  if (fromCookie) {
    try {
      storage?.setItem?.(storageKey, JSON.stringify(fromCookie));
    } catch {}
    return fromCookie;
  }
  const systemDefault = () => {
    const prefersLight = Boolean(globalThis.window?.matchMedia?.('(prefers-color-scheme: light)')?.matches);
    return { ...DEFAULT_PREFS, theme: prefersLight ? 'light' : DEFAULT_PREFS.theme };
  };
  try {
    const raw = storage?.getItem?.(storageKey);
    if (!raw) return systemDefault();
    return normalizePrefs(JSON.parse(raw));
  } catch {
    return systemDefault();
  }
}

export function saveUiPrefs(prefs, storageKey = 'agentmine_ui_prefs_v1', storage = globalThis.localStorage) {
  const clean = normalizePrefs(prefs);
  try {
    storage?.setItem?.(storageKey, JSON.stringify(clean));
  } catch {}
  writeCookieUiPrefs(clean);
  return clean;
}

export function applyUiPrefs(prefs, rootEl = globalThis.document?.documentElement) {
  const clean = normalizePrefs(prefs);
  if (rootEl?.setAttribute) {
    rootEl.setAttribute('data-skin', clean.skin);
    rootEl.setAttribute('data-theme', clean.theme);
    rootEl.setAttribute('data-hand', clean.hand);
  }
  return clean;
}

/**
 * Pure state machine for Bottom-Bar Thumb-Arc Swipe detection.
 * Horizontal drag >= thresholdPx and clearly horizontal (|dx| > |dy| * 1.4) switches hand:
 *   dx > 0 (swipe right) -> 'right'
 *   dx < 0 (swipe left)  -> 'left'
 */
export function evaluateHandSwipe(startX, startY, endX, endY, thresholdPx = 36) {
  const dx = endX - startX;
  const dy = endY - startY;
  if (Math.abs(dx) < thresholdPx) return null;
  if (Math.abs(dx) <= Math.abs(dy) * 1.4) return null;
  return dx > 0 ? 'right' : 'left';
}

export function attachHandSwipeGesture(navEl, { onHandChange, thresholdPx = 36 } = {}) {
  if (!navEl?.addEventListener || typeof onHandChange !== 'function') return () => {};
  let sx = 0;
  let sy = 0;
  let tracking = false;

  const onStart = (e) => {
    const t = e.touches?.[0] || e;
    if (typeof t?.clientX !== 'number') return;
    sx = t.clientX;
    sy = t.clientY;
    tracking = true;
  };

  const onEnd = (e) => {
    if (!tracking) return;
    tracking = false;
    const t = e.changedTouches?.[0] || e;
    if (typeof t?.clientX !== 'number') return;
    const nextHand = evaluateHandSwipe(sx, sy, t.clientX, t.clientY, thresholdPx);
    if (nextHand) onHandChange(nextHand);
  };

  navEl.addEventListener('touchstart', onStart, { passive: true });
  navEl.addEventListener('touchend', onEnd, { passive: true });
  return () => {
    navEl.removeEventListener('touchstart', onStart);
    navEl.removeEventListener('touchend', onEnd);
  };
}

/**
 * Pure scroll-aware chrome controller (Chrome Android / Safari iOS / X / Material 3 pattern):
 * - Scroll down past downThreshold (when scrollY > pinTopPx): hide BOTH top and bottom bars.
 * - Scroll up past upThreshold, or scrollY <= pinTopPx, or near bottom: reveal BOTH bars.
 * - Never hides when paused (e.g. menu open or text input focused).
 */
export function createScrollChromeController({
  downThreshold = 28,
  upThreshold = 16,
  pinTopPx = 48,
} = {}) {
  let lastY = 0;
  let accDown = 0;
  let accUp = 0;
  let hidden = false;

  return {
    get hidden() {
      return hidden;
    },
    reset(y = 0) {
      lastY = Math.max(0, y);
      accDown = 0;
      accUp = 0;
      hidden = false;
      return hidden;
    },
    update(scrollY, { paused = false, atBottom = false } = {}) {
      const y = Math.max(0, Number(scrollY) || 0);
      const delta = y - lastY;
      lastY = y;

      if (paused || y <= pinTopPx || atBottom) {
        accDown = 0;
        accUp = 0;
        hidden = false;
        return hidden;
      }

      if (delta > 0) {
        accDown += delta;
        accUp = 0;
        if (accDown >= downThreshold) hidden = true;
      } else if (delta < 0) {
        accUp += -delta;
        accDown = 0;
        if (accUp >= upThreshold) hidden = false;
      }
      return hidden;
    },
  };
}

export function attachScrollChrome({
  win = globalThis.window,
  doc = globalThis.document,
  isPaused = () => false,
  downThreshold = 28,
  upThreshold = 16,
  pinTopPx = 48,
} = {}) {
  if (!win?.addEventListener || !doc?.body) return () => {};
  const ctrl = createScrollChromeController({ downThreshold, upThreshold, pinTopPx });
  let ticking = false;

  // Promote .ui-top-bar to fixed positioning with reserved body padding so upward scroll
  // ALWAYS reveals the top bar cleanly in every mobile browser (even if an ancestor sets overflow-x)
  const topBar = doc.querySelector?.('.ui-top-bar');
  let appliedFixedTop = false;
  let topBarObserver = null;
  const syncTopBarHeight = () => {
    if (topBar && doc.documentElement?.style) {
      const h = Math.round(topBar.getBoundingClientRect?.().height || 0);
      if (h >= 28 && h <= 72) {
        doc.documentElement.style.setProperty('--ui-topbar-h', `${h}px`);
      }
    }
  };
  if (topBar && doc.documentElement?.style) {
    syncTopBarHeight();
    doc.body.classList.add('ui-fixed-topbar');
    appliedFixedTop = true;
    win.addEventListener('resize', syncTopBarHeight, { passive: true });
    if (typeof win.ResizeObserver === 'function') {
      topBarObserver = new win.ResizeObserver(syncTopBarHeight);
      topBarObserver.observe(topBar);
    }
  }

  // Measure .ui-bottom-nav height so bottom-docked .ui-subtab-bar aligns with 0px gap / 0px overlap
  const syncBottomNavHeight = () => {
    const bNav = doc.querySelector?.('.ui-bottom-nav');
    if (bNav && doc.documentElement?.style) {
      const bh = Math.round(bNav.getBoundingClientRect?.().height || 0);
      if (bh >= 40 && bh <= 96) {
        doc.documentElement.style.setProperty('--ui-bottom-nav-h', `${bh}px`);
      }
    }
  };
  syncBottomNavHeight();
  win.addEventListener('resize', syncBottomNavHeight, { passive: true });

  const isInputFocused = () => {
    const tag = doc.activeElement?.tagName;
    return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';
  };

  const apply = () => {
    ticking = false;
    const y = win.scrollY || doc.documentElement.scrollTop || 0;
    const maxScroll = Math.max(0, doc.documentElement.scrollHeight - win.innerHeight);
    const atBottom = maxScroll > 60 && y >= maxScroll - 24;
    const shouldHide = ctrl.update(y, { paused: isPaused() || isInputFocused(), atBottom });
    doc.body.classList.toggle('ui-chrome-hidden', shouldHide);
  };

  const onScroll = () => {
    if (!ticking) {
      ticking = true;
      (win.requestAnimationFrame || ((fn) => setTimeout(fn, 16)))(apply);
    }
  };

  win.addEventListener('scroll', onScroll, { passive: true });
  const reveal = () => {
    ctrl.reset(win.scrollY || doc.documentElement.scrollTop || 0);
    doc.body.classList.remove('ui-chrome-hidden');
  };
  const detach = () => {
    win.removeEventListener('scroll', onScroll);
    win.removeEventListener('resize', syncBottomNavHeight);
    win.removeEventListener('resize', syncTopBarHeight);
    topBarObserver?.disconnect?.();
    doc.body.classList.remove('ui-chrome-hidden');
    if (appliedFixedTop) doc.body.classList.remove('ui-fixed-topbar');
  };
  detach.reveal = reveal;
  return detach;
}

/**
 * 1-call drop-in that wires Theme (Dark/Light), 6 Skins, Left/Right Hand Arc,
 * Bottom-Bar horizontal thumb-arc swipe, toast feedback, and Scroll-Aware Chrome.
 */
export function wireUiShell({
  doc = globalThis.document,
  win = globalThis.window,
  storageKey = 'agentmine_ui_prefs_v1',
  menuBtn = null,
  popover = null,
  bottomNav = null,
  toastEl = null,
  enableScrollChrome = true,
} = {}) {
  if (!doc) return { destroy() {}, getPrefs: () => ({ ...DEFAULT_PREFS }) };
  let prefs = loadUiPrefs(storageKey, win?.localStorage);
  let toastTimer = null;

  const showToast = (msg) => {
    if (!toastEl) return;
    toastEl.textContent = msg;
    toastEl.classList.add('show');
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toastEl.classList.remove('show'), 1500);
  };

  const sync = (persist = true) => {
    prefs = applyUiPrefs(prefs, doc.documentElement);
    doc.querySelectorAll('[data-set-theme]').forEach((b) => b.classList.toggle('active', b.dataset.setTheme === prefs.theme));
    doc.querySelectorAll('[data-set-skin]').forEach((b) => b.classList.toggle('active', b.dataset.setSkin === prefs.skin));
    doc.querySelectorAll('[data-set-hand]').forEach((b) => b.classList.toggle('active', b.dataset.setHand === prefs.hand));
    if (persist) saveUiPrefs(prefs, storageKey, win?.localStorage);
  };
  sync(false);

  const onMenuClick = (e) => {
    e?.stopPropagation?.();
    if (!popover) return;
    const willOpen = popover.classList.contains('hidden');
    popover.classList.toggle('hidden', !willOpen);
    menuBtn?.setAttribute('aria-expanded', willOpen ? 'true' : 'false');
    if (willOpen) doc.body.classList.remove('ui-chrome-hidden');
  };
  const onDocClick = (e) => {
    if (popover && !popover.classList.contains('hidden') && !popover.contains(e.target) && e.target !== menuBtn && !menuBtn?.contains?.(e.target)) {
      popover.classList.add('hidden');
      menuBtn?.setAttribute('aria-expanded', 'false');
    }
  };

  menuBtn?.addEventListener('click', onMenuClick);
  doc.addEventListener('click', onDocClick);

  doc.querySelectorAll('[data-set-theme]').forEach((b) => {
    b.addEventListener('click', () => { prefs.theme = b.dataset.setTheme; sync(true); });
  });
  doc.querySelectorAll('[data-set-skin]').forEach((b) => {
    b.addEventListener('click', () => { prefs.skin = b.dataset.setSkin; sync(true); });
  });
  doc.querySelectorAll('[data-set-hand]').forEach((b) => {
    b.addEventListener('click', () => {
      prefs.hand = b.dataset.setHand;
      sync(true);
      showToast(prefs.hand === 'left' ? 'Left-hand thumb arc' : 'Right-hand thumb arc');
    });
  });

  const detachSwipe = attachHandSwipeGesture(bottomNav, {
    onHandChange: (nextHand) => {
      if (prefs.hand !== nextHand) {
        prefs.hand = nextHand;
        sync(true);
        showToast(nextHand === 'left' ? 'Left-hand thumb arc' : 'Right-hand thumb arc');
      }
    },
  });

  const detachScroll = enableScrollChrome
    ? attachScrollChrome({
        win,
        doc,
        isPaused: () => Boolean(
          (popover && !popover.classList.contains('hidden')) ||
          doc.querySelector?.('.modal-backdrop:not(.hidden), [role="dialog"]:not(.hidden), .ag-drawer:not(.is-min)')
        ),
      })
    : () => {};

  // Native X/iOS pattern: tapping an already-active bottom tab or sub-tab (or double-tapping) smoothly scrolls to top & reveals bars
  let lastTapTab = null;
  let lastTapAt = 0;
  const onNavTabClick = (e) => {
    const tabBtn = e.target?.closest?.('[data-tab], .bottom-tab, .ui-subtab, button[role="tab"]');
    if (!tabBtn) return;
    if (!tabBtn.closest?.('.ui-bottom-nav, .ui-subtab-bar')) return;
    if (typeof detachScroll.reveal === 'function') detachScroll.reveal();
    else doc.body.classList.remove('ui-chrome-hidden');
    const now = Date.now();
    const isAlreadyActive = tabBtn.classList.contains('active') || tabBtn.getAttribute('aria-selected') === 'true';
    const isDoubleTap = lastTapTab === tabBtn && now - lastTapAt < 420;
    lastTapTab = tabBtn;
    lastTapAt = now;
    const y = win?.scrollY || doc.documentElement?.scrollTop || 0;
    if ((isAlreadyActive || isDoubleTap) && y > 24 && typeof win?.scrollTo === 'function') {
      win.scrollTo({ top: 0, behavior: 'smooth' });
    }
  };
  doc.addEventListener('click', onNavTabClick, true);

  return {
    getPrefs: () => ({ ...prefs }),
    setPrefs: (patch) => {
      prefs = normalizePrefs({ ...prefs, ...patch });
      sync(true);
    },
    revealChrome: () => {
      if (typeof detachScroll.reveal === 'function') detachScroll.reveal();
      else doc.body.classList.remove('ui-chrome-hidden');
    },
    destroy() {
      menuBtn?.removeEventListener('click', onMenuClick);
      doc.removeEventListener('click', onDocClick);
      doc.removeEventListener('click', onNavTabClick, true);
      detachSwipe();
      detachScroll();
    },
  };
}
