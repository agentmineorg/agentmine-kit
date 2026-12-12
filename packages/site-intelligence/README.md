# @agentmine/site-intelligence

> Declarative Layer-1 ($0) Browser Extension Site Customization, Multi-Platform ARIA/DOM Extraction, Obstacle Guard, Nuance Analyzer, and Time-Series Entity Velocity Tracker.

- **Layer:** `L1 ($0 tokens)` · **Zero external runtime dependencies**
- **Source:** 1 file(s), 661 LOC · **Tests:** 2 test suite(s), 148 LOC
- **Entry:** `./src/index.mjs`

## Quick Start (Runnable Example)

Run directly from this package directory:

```bash
node packages/site-intelligence/examples/basic.mjs
```

```js
import {
  createSiteAdapterRegistry,
  extractSiteIntelligence,
  createTimeSeriesTracker,
} from '@agentmine/site-intelligence';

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
```

## Exported API (15)

| Export | Type |
|---|---|
| `AUTH_OR_BOILERPLATE_RE` | RegExp |
| `BOT_BLOCK_RE` | RegExp |
| `BUILTIN_SITE_ADAPTERS` | array constant |
| `LOGIN_URL_RE` | RegExp |
| `analyzeContentNuance` | function |
| `computeVelocityMetrics` | function |
| `createSiteAdapterRegistry` | function |
| `createTimeSeriesTracker` | function |
| `detectPageObstacle` | function |
| `extractSiteIntelligence` | function |
| `extractStatsFromText` | function |
| `isSafePublicUrl` | function |
| `parseAgeToIso` | function |
| `parseCompactNumber` | function |
| `validateSiteAdapter` | function |

## Testing

```bash
node --test packages/site-intelligence/test/*.test.mjs
```
