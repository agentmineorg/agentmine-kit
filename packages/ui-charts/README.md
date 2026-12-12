# @agentmine/ui-charts

> Zero-dependency Layer-1 ($0) adaptive SVG charts (sparklines, bar timelines, Pareto scatter plots, KPI rings) compatible with all 6 AgentMine skins and Dark/Light themes.

- **Layer:** `L1 ($0 tokens)` · **Zero external runtime dependencies**
- **Source:** 1 file(s), 229 LOC · **Tests:** 2 test suite(s), 86 LOC
- **Entry:** `./src/index.mjs`

## Quick Start (Runnable Example)

Run directly from this package directory:

```bash
node packages/ui-charts/examples/basic.mjs
```

```js
import {
  renderSparklineSvg,
  renderBarTimelineSvg,
  renderScatterSvg,
  renderKpiRingSvg,
} from '@agentmine/ui-charts';

const spark = renderSparklineSvg([12, 18, 15, 27, 42, 65], { showArea: true });
const bars = renderBarTimelineSvg([
  { label: 'Mon', value: 14 },
  { label: 'Tue', value: 28 },
  { label: 'Wed', value: 41 },
]);
const scatter = renderScatterSvg(
  [
    { x: 0.2, y: 1365, label: 'Flash Lite', highlight: true },
    { x: 3.1, y: 1455, label: 'Pro', highlight: true },
  ],
  { showFrontier: true, xLabel: 'Cost', yLabel: 'Elo' }
);
const ring = renderKpiRingSvg(94, { label: 'L1 $0' });

console.log({
  sparkBytes: spark.length,
  barsBytes: bars.length,
  scatterBytes: scatter.length,
  ringBytes: ring.length,
});
```

## Exported API (5)

| Export | Type |
|---|---|
| `renderBarTimelineSvg` | function |
| `renderKpiRingSvg` | function |
| `renderScatterSvg` | function |
| `renderSparklineSvg` | function |
| `sanitizeSvgColor` | function |

## Testing

```bash
node --test packages/ui-charts/test/*.test.mjs
```
