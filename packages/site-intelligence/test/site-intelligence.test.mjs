import test from 'node:test';
import assert from 'node:assert/strict';
import {
  analyzeContentNuance,
  computeVelocityMetrics,
  createSiteAdapterRegistry,
  createTimeSeriesTracker,
  detectPageObstacle,
  extractSiteIntelligence,
  isSafePublicUrl,
  parseCompactNumber,
} from '../src/index.mjs';

test('site-intelligence matches built-in & custom site adapters and extracts ARIA entities', () => {
  const reg = createSiteAdapterRegistry();
  assert.equal(reg.matchUrl('https://x.com/i/bookmarks').platform, 'x');
  assert.equal(reg.matchUrl('https://x.com/i/bookmarks').surface, 'bookmark');
  assert.equal(reg.matchUrl('https://github.com/agentmineorg/agentmine-kit').platform, 'github');

  // Register custom user adapter for Substack
  reg.register({
    id: 'substack',
    name: 'Substack',
    domains: ['substack.com'],
    entityType: 'post',
    trackedMetrics: ['likes', 'replies', 'restacks'],
    metricPatterns: { restacks: '(\\d+(?:\\.\\d+)?[kmb]?)\\s*restacks?' },
  });
  assert.equal(reg.matchUrl('https://example.substack.com/p/hello').platform, 'substack');

  const extracted = extractSiteIntelligence(
    {
      nodes: [
        { role: 'article', name: '@founder built a Layer-1 web framework in 30 lines — 14.2K views 420 likes 38 replies 120 bookmarks' },
        { role: 'link', name: 'Home' },
      ],
    },
    { url: 'https://x.com/home', registry: reg }
  );
  assert.equal(extracted.ok, true);
  assert.equal(extracted.count, 1);
  assert.equal(extracted.items[0].author, '@founder');
  assert.equal(extracted.items[0].stats.views, 14200);
  assert.equal(extracted.items[0].stats.likes, 420);
  assert.equal(extracted.items[0].stats.bookmarks, 120);
});

test('site-intelligence detects login walls and validates public URLs safely', () => {
  assert.equal(isSafePublicUrl('https://x.com/agentmine'), true);
  assert.equal(isSafePublicUrl('http://127.0.0.1:4313'), false);
  assert.equal(isSafePublicUrl('http://169.254.169.254/latest'), false);

  const obs = detectPageObstacle({ humanChallenge: { detected: true, type: 'captcha', message: 'CAPTCHA' } });
  assert.equal(obs.blocked, true);
  assert.equal(obs.code, 'captcha');

  const loginUrlObs = detectPageObstacle({}, { url: 'https://x.com/i/flow/login', platform: 'x' });
  assert.equal(loginUrlObs.blocked, true);
  assert.equal(loginUrlObs.code, 'login_wall');

  assert.equal(parseCompactNumber('12.5K'), 12500);
  assert.equal(parseCompactNumber('1.2M'), 1200000);

  const nuance = analyzeContentNuance({ text: 'Everyone says this is a scam and always impossible!' });
  assert.ok(nuance.polarizationScore >= 40);
  assert.equal(nuance.neverAutoPosted, true);
});

test('TimeSeriesTracker tracks longitudinal post/account growth, velocity, acceleration, and breakout status', () => {
  const tracker = createTimeSeriesTracker();
  const t0 = '2026-12-11T10:00:00.000Z';
  const t1 = '2026-12-11T11:00:00.000Z';
  const t2 = '2026-12-11T12:00:00.000Z';

  tracker.recordSnapshot({
    entityId: 'x:post:991',
    label: 'AgentMine Launch Post',
    platform: 'x',
    entityType: 'post',
    publishedAt: '2026-12-11T09:00:00.000Z',
    metrics: { views: 1000, likes: 50, replies: 10, bookmarks: 20 },
    capturedAt: t0,
  });

  const s2 = tracker.recordSnapshot({
    entityId: 'x:post:991',
    platform: 'x',
    metrics: { views: 3500, likes: 210, replies: 42, bookmarks: 90 },
    capturedAt: t1,
  });
  assert.equal(s2.deltas.views.delta, 2500);
  assert.equal(s2.snapshot.velocity.deltaViewsPerHour, 2500);
  assert.equal(s2.snapshot.velocity.breakout, 'viral');

  const s3 = tracker.recordSnapshot({
    entityId: 'x:post:991',
    platform: 'x',
    metrics: { views: 12000, likes: 800, replies: 120, bookmarks: 350 },
    capturedAt: t2,
  });
  assert.equal(s3.deltas.views.delta, 8500);
  assert.ok(s3.snapshot.velocity.acceleration > 0);

  const series = tracker.getSeries('x:post:991');
  assert.equal(series.snapshots.length, 3);
  assert.equal(series.totalGrowth.views.delta, 11000);
  assert.equal(tracker.listEntities().length, 1);

  const directVel = computeVelocityMetrics({ views: 5000, likes: 300, replies: 40 });
  assert.ok(directVel.engagementRate > 5);
});
