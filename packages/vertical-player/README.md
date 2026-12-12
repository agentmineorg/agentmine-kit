# @agentmine/vertical-player

> Lightweight mobile vertical video player chassis: pre-warmed lockstep multi-track deck (<16ms quality flip), uninterrupted audioMaster 60Hz sync, split-screen A/B comparator, TikTok hairline scrubber, and Firefox Android zero-tap-highlight CSS.

- **Layer:** `L1 ($0 tokens)` · **Zero external runtime dependencies**
- **Source:** 2 file(s), 344 LOC · **Tests:** 1 test suite(s), 40 LOC
- **Entry:** `./src/index.mjs`

## Quick Start (Runnable Example)

Run directly from this package directory:

```bash
node packages/vertical-player/examples/basic.mjs
```

```js
import { computeDeckSyncAction } from '@agentmine/vertical-player';

const gentleDrift = computeDeckSyncAction({
  masterTimeSec: 4.12,
  followerTimeSec: 4.0,
  followerDurationSec: 12.0,
});

const largeDrift = computeDeckSyncAction({
  masterTimeSec: 6.5,
  followerTimeSec: 4.0,
  followerDurationSec: 12.0,
});

console.log({
  gentleDriftAction: gentleDrift,
  largeDriftAction: largeDrift,
});
```

## Exported API (3)

| Export | Type |
|---|---|
| `computeDeckSyncAction` | function |
| `createVerticalPlayerDeck` | function |
| `setModalVideoIsolation` | function |

## Testing

```bash
node --test packages/vertical-player/test/*.test.mjs
```
