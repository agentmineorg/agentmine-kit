# agentmine-kit

Layer-1 (`$0` token) reusable engineering foundation for AgentMine web applications.

Instead of repeating 40+ LLM debugging turns across every vertical app (mobile ergonomics, Firefox Android tap-highlight flashes, Colab GPU leaks, Playwright QA), this monorepo encodes battle-tested solutions directly into deterministic, zero-token code packages.

## Packages

| Package | Purpose |
|---|---|
| [`@agentmine/qa-founder`](./packages/qa-founder) | Universal Playwright mobile (`390×844`) & live URL QA engine + CLI (`agentmine-qa`). Catches JS errors, horizontal overflow, thumb-zone nav, `>250ms` tab lag, Firefox Android `cursor:pointer` tap-highlight traps, and accidental side effects at `$0` tokens. |
| [`@agentmine/autonomy-core`](./packages/autonomy-core) | Glass-Box `DecisionLadder` (L1 → L2 → L3 with daily budget caps), `CausalAuditLedger` (finding + fix timestamps + causal link), `sanitizeUiPatch`, `AutonomyModeController`, and `createRbacEngine`. |
| [`@agentmine/colab-runner`](./packages/colab-runner) | Safe Google Colab GPU batch runner with 4-layer anti-leak protection (`google.colab.runtime.unassign()`, startup sweeper, periodic watchdog, emergency stop), short per-item `colab exec` calls with persistent VRAM caching, calibrated `T4`/`L4` cost-benefit selector, and rolling 10-run benchmarks. |
| [`@agentmine/vertical-player`](./packages/vertical-player) | App-agnostic mobile vertical video player chassis: pre-warmed lockstep multi-track deck (`<16ms` quality flip), uninterrupted `audioMaster` 60 Hz sync, modal `<video>` hit-test isolation, 2px TikTok hairline scrubber, and zero Firefox Android tap-highlight CSS. |
| [`@agentmine/data-grid`](./packages/data-grid) | Zero-dependency SQL-for-humans query engine & progressive-disclosure UI for tables and mobile card lists: universal search (`WHERE`), typed column filters, multi-column `ORDER BY`, `GROUP BY` + aggregates, configurable `LIMIT`/`OFFSET` pagination (first/prev/jump/next/last), bulk select + bulk update/delete, and CSV/JSON export. |

## Quick Usage

```bash
# Run all Layer-1 unit tests across the 5 packages
npm test

# Audit any deployed mobile web app live ($0 tokens)
npm run qa:live -- --url https://your-app.example --viewport 390x844
```
