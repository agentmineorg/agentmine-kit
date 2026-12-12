# @agentmine/autonomy-core

> Glass-Box L1/L2/L3 decision ladder, causal audit ledger, declarative UI patch sanitizer, autonomy mode controller, and multi-tenant RBAC engine.

- **Layer:** `L1 ($0 tokens)` · **Zero external runtime dependencies**
- **Source:** 1 file(s), 445 LOC · **Tests:** 2 test suite(s), 123 LOC
- **Entry:** `./src/index.mjs`

## Quick Start (Runnable Example)

Run directly from this package directory:

```bash
node packages/autonomy-core/examples/basic.mjs
```

```js
import {
  DecisionLadder,
  CausalAuditLedger,
  AutonomyModeController,
  sanitizeUiPatch,
} from '@agentmine/autonomy-core';

const ladder = new DecisionLadder({ dailyL3BudgetUsd: 1.0 });
const outcome = ladder.runL1('route_support_ticket', () => ({ queue: 'billing' }));

const ledger = new CausalAuditLedger();
const entry = ledger.record({
  title: 'Top bar overlapped status banner on 390x844',
  category: 'qa',
  finding: 'Top bar overlapped status banner on 390x844',
  fix: 'Synced --ui-topbar-h via ResizeObserver',
  causalLink: 'commit:43b3c08',
});

const autonomy = new AutonomyModeController({ initialMode: 'approval' });
const safePatch = sanitizeUiPatch({ theme: 'light', skin: 'x', hand: 'right' });
let unsafeBlocked = false;
try {
  sanitizeUiPatch({ script: '<script>alert(1)</script>' });
} catch {
  unsafeBlocked = true;
}

console.log({
  layerUsed: outcome.layer,
  auditEntries: ledger.list().length,
  recordedId: entry.id,
  autonomyMode: autonomy.mode,
  sanitizedKeys: Object.keys(safePatch),
  unsafeBlocked,
});
```

## Exported API (7)

| Export | Type |
|---|---|
| `AutonomyModeController` | class / constructor |
| `CausalAuditLedger` | class / constructor |
| `DecisionLadder` | class / constructor |
| `createFrictionEngine` | function |
| `createId` | function |
| `createRbacEngine` | function |
| `sanitizeUiPatch` | function |

## Testing

```bash
node --test packages/autonomy-core/test/*.test.mjs
```
