# @agentmine/app-starter

> Golden Layer-1 ($0) AgentMine web app scaffold pre-wired with ui-shell, data-grid, qa-founder, 0ms theme boot, favicon, hash-busted assets, bottom thumb-zone sub-tabs, and pre-push QA gate.

- **Layer:** `L1 ($0 tokens)` · **Zero external runtime dependencies**
- **Source:** 1 file(s), 629 LOC · **Tests:** 1 test suite(s), 79 LOC
- **Entry:** `./src/index.mjs`

## Quick Start (Runnable Example)

Run directly from this package directory:

```bash
node packages/app-starter/examples/basic.mjs
```

```js
import { buildFrameworkAppFiles, slugifyAppName } from '@agentmine/app-starter';

const slug = slugifyAppName('Customer Feedback Tracker');
const files = buildFrameworkAppFiles({
  slug,
  title: 'Feedback Tracker',
  port: 4399,
});

console.log({
  slug,
  generatedFiles: Object.keys(files),
  serverLines: files['src/server.mjs'].split('\n').length,
});
```

## Exported API (5)

| Export | Type |
|---|---|
| `buildFrameworkAppFiles` | function |
| `buildGoldenAppFiles` | function |
| `scaffoldFrameworkApp` | function |
| `scaffoldGoldenApp` | function |
| `slugifyAppName` | function |

## Testing

```bash
node --test packages/app-starter/test/*.test.mjs
```
