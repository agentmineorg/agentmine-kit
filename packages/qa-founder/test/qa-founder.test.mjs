import test from 'node:test';
import assert from 'node:assert/strict';
import { evaluateFounderInvariants, parseViewport, computeContrastRatio } from '../src/index.mjs';

test('parseViewport parses strings and objects safely', () => {
  assert.deepEqual(parseViewport('390x844'), { width: 390, height: 844 });
  assert.deepEqual(parseViewport({ width: 1280, height: 720 }), { width: 1280, height: 720 });
  assert.deepEqual(parseViewport('invalid'), { width: 390, height: 844 });
});

test('evaluateFounderInvariants passes healthy mobile app and catches Firefox tap-highlight + overflow bugs', () => {
  const clean = evaluateFounderInvariants({
    httpStatus: 200,
    pageErrors: [],
    consoleErrors: [],
    scrollWidth: 390,
    innerWidth: 390,
    innerHeight: 844,
    bottomNavRect: { top: 786, bottom: 844, height: 58 },
    maxTabSwitchMs: 84,
    videoStages: [{ id: 'player-stage', cursor: 'default' }],
    sideEffectCheck: { ok: true, detail: 'before=8, after=8' },
  });
  assert.equal(clean.ok, true);
  assert.equal(clean.failed.length, 0);

  const buggy = evaluateFounderInvariants({
    httpStatus: 200,
    pageErrors: ['TypeError: x is undefined'],
    consoleErrors: [],
    scrollWidth: 428,
    innerWidth: 390,
    innerHeight: 844,
    maxTabSwitchMs: 410,
    videoStages: [{ id: 'player-stage', cursor: 'pointer' }],
  });
  assert.equal(buggy.ok, false);
  const failedNames = buggy.failed.map((f) => f.name);
  assert.ok(failedNames.includes('zero_page_errors'));
  assert.ok(failedNames.includes('zero_horizontal_overflow'));
  assert.ok(failedNames.includes('instant_tab_transitions_under_250ms'));
  assert.ok(failedNames.includes('zero_firefox_android_tap_highlight_trap_on_video_stages'));
});

test('computeContrastRatio measures WCAG 2.1 contrast accurately', () => {
  assert.equal(computeContrastRatio({ r: 0, g: 0, b: 0 }, { r: 255, g: 255, b: 255 }), 21);
  assert.equal(computeContrastRatio({ r: 255, g: 255, b: 255 }, { r: 255, g: 255, b: 255 }), 1);
  assert.ok(computeContrastRatio({ r: 11, g: 87, b: 208 }, { r: 255, g: 255, b: 255 }) >= 6.0);
  assert.ok(computeContrastRatio({ r: 186, g: 230, b: 253 }, { r: 227, g: 242, b: 253 }) < 1.5);
});
