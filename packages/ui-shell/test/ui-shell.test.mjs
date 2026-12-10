import assert from 'node:assert/strict';
import test from 'node:test';
import {
  VALID_SKINS,
  VALID_THEMES,
  VALID_HANDS,
  normalizePrefs,
  loadUiPrefs,
  saveUiPrefs,
  applyUiPrefs,
  evaluateHandSwipe,
  createScrollChromeController,
  ICON_PATHS,
  svgIcon,
} from '../src/index.mjs';

test('ui-shell normalizes, persists, and applies all 6 skins x 2 themes x 2 hands', () => {
  assert.deepEqual(VALID_SKINS, ['x', 'tiktok', 'google', 'reddit', 'facebook', 'microsoft']);
  assert.deepEqual(VALID_THEMES, ['dark', 'light']);
  assert.deepEqual(VALID_HANDS, ['right', 'left']);

  const store = new Map();
  const fakeStorage = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, v),
  };

  const attrs = {};
  const fakeRoot = { setAttribute: (k, v) => { attrs[k] = v; } };

  for (const skin of VALID_SKINS) {
    for (const theme of VALID_THEMES) {
      for (const hand of VALID_HANDS) {
        saveUiPrefs({ skin, theme, hand }, 'test_prefs', fakeStorage);
        const loaded = loadUiPrefs('test_prefs', fakeStorage);
        assert.deepEqual(loaded, { skin, theme, hand });
        applyUiPrefs(loaded, fakeRoot);
        assert.equal(attrs['data-skin'], skin);
        assert.equal(attrs['data-theme'], theme);
        assert.equal(attrs['data-hand'], hand);
      }
    }
  }

  assert.deepEqual(normalizePrefs({ skin: 'unknown', theme: 'neon', hand: 'both' }), {
    skin: 'x',
    theme: 'dark',
    hand: 'right',
  });
});

test('evaluateHandSwipe detects horizontal thumb-arc swipes and ignores taps/vertical scrolls', () => {
  assert.equal(evaluateHandSwipe(200, 800, 120, 804), 'left');
  assert.equal(evaluateHandSwipe(120, 800, 210, 806), 'right');
  assert.equal(evaluateHandSwipe(150, 800, 165, 802), null, 'Short tap/jitter ignored');
  assert.equal(evaluateHandSwipe(150, 800, 190, 720), null, 'Vertical scroll ignored');
});

test('createScrollChromeController hides on downward scroll, reveals on upward scroll, and respects top/bottom/pause guards', () => {
  const ctrl = createScrollChromeController({ downThreshold: 28, upThreshold: 16, pinTopPx: 48 });
  assert.equal(ctrl.update(48), false, 'Pinned visible near top');
  assert.equal(ctrl.update(64), false, 'Small 16px initial scroll past top stays visible');
  assert.equal(ctrl.update(95), true, 'Scrolling down past 28px threshold hides chrome');
  assert.equal(ctrl.update(88), true, 'Tiny 7px jitter up does not flap chrome');
  assert.equal(ctrl.update(70), false, 'Scrolling up >= 16px reveals chrome');
  assert.equal(ctrl.update(140), true, 'Scrolling down again hides chrome');
  assert.equal(ctrl.update(180, { paused: true }), false, 'Paused (menu/input active) forces visible');
  assert.equal(ctrl.update(220, { atBottom: true }), false, 'At page bottom forces visible');
});

test('svgIcon renders crisp monochrome SVGs with zero emojis', () => {
  for (const name of Object.keys(ICON_PATHS)) {
    const html = svgIcon(name, 18, 'ic');
    assert.match(html, /^<svg class="ic" width="18" height="18"[^>]*stroke="currentColor"/);
    assert.equal(/\p{Extended_Pictographic}/u.test(html), false, `Icon "${name}" must not contain emoji`);
  }
});
