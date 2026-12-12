# @agentmine/framework

> Unified Layer-1 ($0) AgentMine Web Framework composing server-kit, auth-sdk, secrets-local, crud-store, data-grid, ui-shell, ai-router, autonomy-core, site-intelligence, and browser-sdk into a single declarative defineAgentMineApp(spec) runtime.

- **Layer:** `L1 ($0 tokens)` · **Zero external runtime dependencies**
- **Source:** 5 file(s), 4454 LOC · **Tests:** 2 test suite(s), 189 LOC
- **Entry:** `./src/index.mjs`

## Quick Start (Runnable Example)

Run directly from this package directory:

```bash
node packages/framework/examples/basic.mjs
```

```js
import { defineAgentMineApp } from '@agentmine/framework';

const app = await defineAgentMineApp({
  slug: 'demo-notes',
  title: 'Notes Studio',
  backend: 'memory',
  port: 0,
  collections: [
    {
      name: 'notes',
      label: 'Notes',
      singularLabel: 'Note',
      columns: [
        { key: 'title', label: 'Title', type: 'text', required: true },
        { key: 'status', label: 'Status', type: 'enum', options: ['draft', 'active'], defaultValue: 'active' },
      ],
      seedItems: [{ title: 'Welcome to @agentmine/framework', status: 'active' }],
    },
  ],
});

const running = await app.start();
try {
  const health = await fetch(`${running.url}/api/health`).then((r) => r.json());
  const mcpList = await fetch(`${running.url}/mcp`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
  }).then((r) => r.json());

  console.log({
    url: running.url,
    ok: health.ok,
    autoMcpTools: mcpList.result.tools.map((t) => t.name),
  });
} finally {
  await running.close();
}
```

## Exported API (1)

| Export | Type |
|---|---|
| `defineAgentMineApp` | function |

## Testing

```bash
node --test packages/framework/test/*.test.mjs
```
