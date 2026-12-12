import {
  createSiteAdapterRegistry,
  extractSiteIntelligence,
  createTimeSeriesTracker,
} from '../src/index.mjs';

const registry = createSiteAdapterRegistry();
const snapshot = {
  nodes: [
    {
      role: 'article',
      name: '@agentmine We extracted 23 zero-dependency packages. 14.2K views 620 likes 48 replies 95 reposts',
    },
  ],
};

const intel = extractSiteIntelligence(snapshot, {
  url: 'https://x.com/agentmine/status/123456',
  registry,
});

const tracker = createTimeSeriesTracker();
tracker.recordSnapshot({
  entityId: 'x:agentmine:123456',
  platform: 'x',
  metrics: { views: 8_500, likes: 310 },
  capturedAt: new Date(Date.now() - 3_600_000).toISOString(),
});
const second = tracker.recordSnapshot({
  entityId: 'x:agentmine:123456',
  platform: 'x',
  metrics: { views: 14_200, likes: 620 },
  capturedAt: new Date().toISOString(),
});

console.log({
  adaptersCount: registry.list().length,
  extractedCount: intel.count,
  viewsDelta: second.deltas.views?.delta,
  breakout: second.snapshot.velocity.breakout,
});
