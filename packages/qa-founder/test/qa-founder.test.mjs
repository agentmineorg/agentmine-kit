import test from 'node:test';
import assert from 'node:assert/strict';
import {
  evaluateFounderInvariants,
  parseViewport,
  computeContrastRatio,
  summarizeWeightedFlowReport,
  auditTenantIsolation,
} from '../src/index.mjs';

test('parseViewport parses strings and objects safely', () => {
  assert.deepEqual(parseViewport('390x844'), { width: 390, height: 844 });
  assert.deepEqual(parseViewport({ width: 1280, height: 720 }), { width: 1280, height: 720 });
  assert.deepEqual(parseViewport('invalid'), { width: 390, height: 844 });
});

test('evaluateFounderInvariants passes healthy mobile app and catches wrapped bottom tabs, cache skew & overflow bugs', () => {
  const clean = evaluateFounderInvariants({
    httpStatus: 200,
    pageErrors: [],
    consoleErrors: [],
    scrollWidth: 390,
    innerWidth: 390,
    innerHeight: 844,
    bottomNavRect: { top: 786, bottom: 844, height: 58 },
    bottomNavTabRects: [
      { text: 'Review', top: 786, bottom: 844, left: 0, width: 97, height: 58 },
      { text: 'Signals', top: 786, bottom: 844, left: 97, width: 97, height: 58 },
      { text: 'AI Studio', top: 786, bottom: 844, left: 194, width: 97, height: 58 },
      { text: 'Table', top: 786, bottom: 844, left: 291, width: 99, height: 58 },
    ],
    localAssetChecks: [
      { href: '/styles.css?v=abc12345', hasVersionParam: true },
      { href: '/app.js?v=def67890', hasVersionParam: true },
    ],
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
    bottomNavRect: { top: 786, bottom: 844, height: 58 },
    bottomNavTabRects: [
      { text: 'Review', top: 786, bottom: 844, left: 0, width: 130, height: 58 },
      { text: 'Signals', top: 786, bottom: 844, left: 130, width: 130, height: 58 },
      { text: 'AI Studio', top: 786, bottom: 844, left: 260, width: 130, height: 58 },
      { text: 'Table', top: 844, bottom: 902, left: 0, width: 130, height: 58 },
    ],
    localAssetChecks: [{ href: '/styles.css', hasVersionParam: false }],
    tabReloadPersistence: { ok: false, detail: 'expected="studio", afterReload="review"' },
    inViewportActionChecks: [{ label: 'Edit Persona', inViewport: false, top: -320 }],
    modelSelectorChecks: [{ id: 'aiModelSelect', options: ['gemini-2.5-flash'] }],
    rawTableDumpCheck: { ok: false, detail: 'Found raw ISO timestamp' },
    faviconCheck: { ok: false, detail: 'Missing <link rel="icon">' },
    apiKeysCheck: { ok: false, detail: 'Missing API Keys management panel' },
    filterGroupsCheck: { ok: false, detail: 'Wrapped pill soup' },
    unassistedFormsCheck: { ok: false, detail: 'captureSignalForm (11 manual fields, no AI Auto-Fill)' },
    inputStyleCheck: { ok: false, detail: 'Unstyled/browser-default inputs detected: quickSignalInput' },
    paginationCheck: { ok: false, detail: 'Unpaginated long lists detected: activity: qaLedgerList (20 visible items > 10 cap)' },
    scrollChromeRevealCheck: { ok: false, detail: 'y=180, topVisible=false(top=-180px), bottomVisible=true' },
    subtabsThumbZoneCheck: { ok: false, detail: 'settings: settings parked at top (top=60px < 464px thumb zone)' },
    doubleEscapedHtmlCheck: { ok: false, detail: 'double-escaped entities in visible text: &amp;' },
    cardPillOverflowCheck: { ok: false, detail: 'pills overflowing card border: [{"text":"long","overflowPx":18}]' },
    maxTabSwitchMs: 410,
    videoStages: [{ id: 'player-stage', cursor: 'pointer' }],
  });
  assert.equal(buggy.ok, false);
  const failedNames = buggy.failed.map((f) => f.name);
  assert.ok(failedNames.includes('zero_page_errors'));
  assert.ok(failedNames.includes('zero_horizontal_overflow'));
  assert.ok(failedNames.includes('single_row_bottom_nav_no_wrapping'));
  assert.ok(failedNames.includes('versioned_local_assets_no_cache_skew'));
  assert.ok(failedNames.includes('tab_persists_across_reload'));
  assert.ok(failedNames.includes('action_targets_open_in_viewport'));
  assert.ok(failedNames.includes('live_non_obsolete_model_selectors'));
  assert.ok(failedNames.includes('zero_raw_table_dumps_or_iso_timestamps'));
  assert.ok(failedNames.includes('valid_favicon_declared_and_loaded'));
  assert.ok(failedNames.includes('api_keys_management_present_and_safe'));
  assert.ok(failedNames.includes('distinct_filter_groups_no_pill_soup'));
  assert.ok(failedNames.includes('zero_unassisted_long_forms'));
  assert.ok(failedNames.includes('consistent_input_styling'));
  assert.ok(failedNames.includes('bounded_list_pagination'));
  assert.ok(failedNames.includes('scroll_up_reveals_top_and_bottom_bars'));
  assert.ok(failedNames.includes('subtabs_in_bottom_thumb_zone_mobile'));
  assert.ok(failedNames.includes('zero_double_escaped_html_entities'));
  assert.ok(failedNames.includes('zero_card_pill_overflow'));
  assert.ok(failedNames.includes('instant_tab_transitions_under_250ms'));
  assert.ok(failedNames.includes('zero_firefox_android_tap_highlight_trap_on_video_stages'));
});

test('evaluateFounderInvariants enforces 3-Block, Block 2 window controls, orthogonal FLAVORS & single-border discipline', () => {
  const clean = evaluateFounderInvariants({
    httpStatus: 200,
    pageErrors: [],
    consoleErrors: [],
    scrollWidth: 390,
    innerWidth: 390,
    innerHeight: 844,
    block3CompactCheck: { ok: true, detail: 'block3Height=58px' },
    pureBlock1Check: { ok: true, detail: 'pure data' },
    block2HeaderCheck: { ok: true, detail: 'headH=34, pinned=true' },
    block2OverlapCheck: { ok: true, detail: 'lastBottom=339, drawerTop=415' },
    expandedRowCleanCheck: { ok: true, detail: '0 dupes' },
    flavorsOrthogonalCheck: { ok: true, detail: 'p1!=p2, map!=cards' },
    singleBorderDisciplineCheck: { ok: true, detail: 'top=0px, bot=0px' },
  });
  assert.equal(clean.ok, true);

  const regressed = evaluateFounderInvariants({
    httpStatus: 200,
    pageErrors: [],
    consoleErrors: [],
    scrollWidth: 390,
    innerWidth: 390,
    innerHeight: 844,
    block3CompactCheck: { ok: false, detail: 'block3Height=133px' },
    pureBlock1Check: { ok: false, detail: 'leaked: .ag-pills' },
    block2HeaderCheck: { ok: false, detail: 'backdrop visible' },
    block2OverlapCheck: { ok: false, detail: 'lastBottom=600, drawerTop=415' },
    expandedRowCleanCheck: { ok: false, detail: 'dupCheckbox=1' },
    flavorsOrthogonalCheck: { ok: false, detail: 'p1===p2' },
    singleBorderDisciplineCheck: { ok: false, detail: 'cardBorderTop=1px' },
  });
  const failedNames = regressed.failed.map((f) => f.name);
  assert.ok(failedNames.includes('compact_block3_height_mobile'));
  assert.ok(failedNames.includes('pure_block1_no_stray_controls_mobile'));
  assert.ok(failedNames.includes('block2_pinned_single_row_header'));
  assert.ok(failedNames.includes('zero_block2_overlap_over_block1'));
  assert.ok(failedNames.includes('zero_duplicate_expanded_row_chrome'));
  assert.ok(failedNames.includes('orthogonal_group_pagination_and_views'));
  assert.ok(failedNames.includes('single_border_discipline_mobile'));
});

test('summarizeWeightedFlowReport computes weighted score and runtime optimization trend', () => {
  const report = summarizeWeightedFlowReport({
    appName: 'desk',
    baseUrl: 'https://desk.agentmine.org',
    totalDurationMs: 4200,
    previousHistory: [{ totalDurationMs: 5100 }],
    flows: [
      { id: 'f1', name: 'Core Review', weight: 3, ok: true, durationMs: 1800 },
      { id: 'f2', name: 'Signals', weight: 2, ok: true, durationMs: 1400 },
      { id: 'f3', name: 'Table', weight: 1, ok: false, durationMs: 1000 },
    ],
  });
  assert.equal(report.ok, false);
  assert.equal(report.weightedScore, 83);
  assert.equal(report.speedTrend, 'faster');
  assert.equal(report.deltaDurationMs, -900);
  assert.equal(report.slowestFlow.id, 'f1');
});

test('computeContrastRatio measures WCAG 2.1 contrast accurately', () => {
  assert.equal(computeContrastRatio({ r: 0, g: 0, b: 0 }, { r: 255, g: 255, b: 255 }), 21);
  assert.equal(computeContrastRatio({ r: 255, g: 255, b: 255 }, { r: 255, g: 255, b: 255 }), 1);
  assert.ok(computeContrastRatio({ r: 11, g: 87, b: 208 }, { r: 255, g: 255, b: 255 }) >= 6.0);
  assert.ok(computeContrastRatio({ r: 186, g: 230, b: 253 }, { r: 227, g: 242, b: 253 }) < 1.5);
});

test('auditTenantIsolation passes isolated tenant resolvers and catches shared buckets, traversal & false success', () => {
  const pass = auditTenantIsolation({
    pathResolver: (userId, bucket) => {
      if (!/^[a-z0-9_-]+$/i.test(String(userId))) throw new Error('unsafe');
      return `/tmp/data/users/${userId}/${bucket}`;
    },
    jobResults: [
      { ok: true, status: 'sent_unverified', succeeded: ['youtube'], unsupported: [] },
      { ok: false, status: 'partial', succeeded: ['x'], unsupported: ['reddit'] },
    ],
  });
  assert.equal(pass.ok, true);

  const fail = auditTenantIsolation({
    pathResolver: (_userId, bucket) => `/tmp/data/${bucket}/shared.jpg`,
    jobResults: [
      { ok: true, status: 'scheduled', succeeded: [], unsupported: [] },
      { ok: true, status: 'scheduled', succeeded: ['x'], unsupported: ['reddit'] },
    ],
  });
  assert.equal(fail.ok, false);
  const failedNames = fail.failed.map((f) => f.name);
  assert.ok(failedNames.includes('tenant_bucket_isolated_proofs'));
  assert.ok(failedNames.includes('tenant_traversal_rejected'));
  assert.ok(failedNames.includes('honest_job_status_no_false_success'));
});
