# @agentmine/qa-founder

> Zero-token Layer-1 Playwright Founder QA engine & CLI for auditing live and local mobile web apps against ergonomics, performance, visual, and zero-side-effect invariants.

- **Layer:** `L1 ($0 tokens)` · **Zero external runtime dependencies**
- **Source:** 1 file(s), 1451 LOC · **Tests:** 1 test suite(s), 123 LOC
- **Entry:** `./src/index.mjs`

## Quick Start (Runnable Example)

Run directly from this package directory:

```bash
node packages/qa-founder/examples/basic.mjs
```

```js
import {
  evaluateFounderInvariants,
  computeContrastRatio,
  parseViewport,
} from '@agentmine/qa-founder';

const viewport = parseViewport('390x844');
const contrast = computeContrastRatio('rgb(255, 255, 255)', 'rgb(15, 20, 25)');
const report = evaluateFounderInvariants({
  viewport,
  topBarHeight: 44,
  horizontalOverflowPx: 0,
  wrappedNavCount: 0,
  bottomNavInThumbZone: true,
  subtabsInThumbZone: true,
  scrollRevealWorks: true,
  consoleErrors: [],
  pageErrors: [],
  faviconLoaded: true,
  rawJsonDumps: 0,
  doubleEscapedEntities: 0,
  overflowingPills: 0,
});

console.log({
  viewport,
  contrastRatio: Number(contrast.toFixed(2)),
  passed: report.passed,
  passedChecks: report.checks.filter((c) => c.pass).length,
});
```

## Exported API (13)

| Export | Type |
|---|---|
| `assertTargetOpensInViewport` | function |
| `auditLiveApp` | function |
| `auditPageContrast` | function |
| `auditSkinThemeMatrix` | function |
| `auditVisualCraftL3Fast` | function |
| `computeContrastRatio` | function |
| `evaluateFounderInvariants` | function |
| `findChromeBinary` | function |
| `loadPlaywright` | function |
| `parseViewport` | function |
| `runPersonaSuite` | function |
| `runWeightedFlowSuite` | function |
| `summarizeWeightedFlowReport` | function |

## Testing

```bash
node --test packages/qa-founder/test/*.test.mjs
```
