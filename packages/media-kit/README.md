# @agentmine/media-kit

> Zero-dependency Layer-1 ($0) short-form video primitives: kinetic ASS subtitle generator, smart dead-air trim planner, DP cheapest-clip duration solver, FFprobe media QA gate, and crash-resumable scene checkpoints.

- **Layer:** `L1 ($0 tokens)` · **Zero external runtime dependencies**
- **Source:** 1 file(s), 333 LOC · **Tests:** 2 test suite(s), 123 LOC
- **Entry:** `./src/index.mjs`

## Quick Start (Runnable Example)

Run directly from this package directory:

```bash
node packages/media-kit/examples/basic.mjs
```

```js
import {
  buildKineticCaptionChunks,
  buildAssDocument,
  solveCheapestClipDurations,
  evaluateMediaProbe,
} from '@agentmine/media-kit';

const chunks = buildKineticCaptionChunks('Build faster apps with Layer 1 primitives today.', {
  durationSec: 6,
  wordsPerChunk: 3,
});
const ass = buildAssDocument(chunks);

const clipPlan = solveCheapestClipDurations({
  targetDurationSec: 24,
  clipOptions: [
    { durationSec: 5, costUsd: 0.25, label: '5s' },
    { durationSec: 8, costUsd: 0.35, label: '8s' },
  ],
});

const qa = evaluateMediaProbe({
  durationSec: 24,
  width: 1080,
  height: 1920,
  fps: 30,
  hasAudio: true,
  hasSpeech: true,
});

console.log({
  captionChunks: chunks.length,
  assLines: ass.split('\n').length,
  cheapestPlanCostUsd: clipPlan.totalCostUsd,
  mediaQaOk: qa.ok,
});
```

## Exported API (9)

| Export | Type |
|---|---|
| `buildAssDocument` | function |
| `buildKineticCaptionChunks` | function |
| `createSceneCheckpointStore` | function |
| `evaluateMediaProbe` | function |
| `formatAssTimestamp` | function |
| `parseSilenceDetectLog` | function |
| `planSmartPaceTrim` | function |
| `sanitizeAssText` | function |
| `solveCheapestClipDurations` | function |

## Testing

```bash
node --test packages/media-kit/test/*.test.mjs
```
