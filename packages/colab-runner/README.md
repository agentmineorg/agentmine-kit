# @agentmine/colab-runner

> Safe Google Colab GPU runner with 4-layer anti-leak protection (in-VM runtime.unassign deadman switch, startup sweeper, periodic watchdog, emergency stop), per-clip VRAM-cached batch execution, and rolling benchmark telemetry.

- **Layer:** `L1 ($0 tokens)` · **Zero external runtime dependencies**
- **Source:** 1 file(s), 372 LOC · **Tests:** 1 test suite(s), 102 LOC
- **Entry:** `./src/index.mjs`

## Quick Start (Runnable Example)

Run directly from this package directory:

```bash
node packages/colab-runner/examples/basic.mjs
```

```js
import {
  resolveOptimalColabGpu,
  buildInVmDeadmanPython,
  COLAB_CU_PER_HOUR,
} from '@agentmine/colab-runner';

const gpu = resolveOptimalColabGpu({ task: 'video_upscale' });
const deadman = buildInVmDeadmanPython({ maxRuntimeSec: 600 });

console.log({
  selectedGpu: gpu,
  t4CostUnitsPerHour: COLAB_CU_PER_HOUR.T4,
  includesUnassignGuard: deadman.includes('runtime.unassign'),
});
```

## Exported API (11)

| Export | Type |
|---|---|
| `COLAB_CU_PER_HOUR` | object constant |
| `ColabBenchmarkStore` | class / constructor |
| `buildInVmDeadmanPython` | function |
| `parseColabSessionsJson` | function |
| `probeColabStatus` | function |
| `resolveColabBin` | function |
| `resolveOptimalColabGpu` | function |
| `runCli` | function |
| `runColabBatchJob` | function |
| `stopColabSessions` | function |
| `sweepOrphanedColabSessions` | function |

## Testing

```bash
node --test packages/colab-runner/test/*.test.mjs
```
