# @agentmine/context-guard

> Zero-dependency Layer-1 ($0) token budget, context-window occupancy, KV prompt-cache hit-rate & cold-drop analyzer, and structured handoff synthesizer.

- **Layer:** `L1 ($0 tokens)` · **Zero external runtime dependencies**
- **Source:** 1 file(s), 225 LOC · **Tests:** 2 test suite(s), 75 LOC
- **Entry:** `./src/index.mjs`

## Quick Start (Runnable Example)

Run directly from this package directory:

```bash
node packages/context-guard/examples/basic.mjs
```

```js
import {
  analyzeTokenTelemetry,
  buildCompactHandoffMarkdown,
  estimateTokens,
  formatTokenCount,
} from '@agentmine/context-guard';

const t0 = Date.now() - 12 * 60_000;
const report = analyzeTokenTelemetry([
  { inputTokens: 35_000, cacheReadTokens: 29_000, outputTokens: 900, timestampMs: t0 },
  { inputTokens: 52_000, cacheReadTokens: 44_000, outputTokens: 1_100, timestampMs: t0 + 90_000 },
  { inputTokens: 78_000, cacheReadTokens: 66_000, outputTokens: 1_400, timestampMs: t0 + 180_000 },
]);

const handoff = buildCompactHandoffMarkdown({
  objective: 'Launch Kit Playground v2',
  completed: ['Hardened 16 packages', 'Added 100 unit & security tests'],
  nextSteps: ['Deploy live', 'Inspect mobile screenshots'],
  keyFiles: ['packages/framework/src/index.mjs'],
});

console.log({
  currentContext: formatTokenCount(report.currentContextTokens),
  cacheHitPct: report.overallCacheHitPct,
  healthScore: report.healthScore,
  recommendation: report.recommendation,
  handoffTokens: estimateTokens(handoff),
});
```

## Exported API (7)

| Export | Type |
|---|---|
| `DEFAULT_PRICING_PER_1M` | object constant |
| `DEFAULT_THRESHOLDS` | object constant |
| `analyzeTokenTelemetry` | function |
| `buildCompactHandoffMarkdown` | function |
| `estimateSessionCostUsd` | function |
| `estimateTokens` | function |
| `formatTokenCount` | function |

## Testing

```bash
node --test packages/context-guard/test/*.test.mjs
```
