# @agentmine/mcp-kit

> Zero-dependency Layer-1 ($0) Model Context Protocol (MCP) JSON-RPC 2.0 server toolkit supporting both Streamable HTTP (POST /mcp) and Stdio transports for Node and Cloudflare Workers.

- **Layer:** `L1 ($0 tokens)` · **Zero external runtime dependencies**
- **Source:** 1 file(s), 383 LOC · **Tests:** 2 test suite(s), 122 LOC
- **Entry:** `./src/index.mjs`

## Quick Start (Runnable Example)

Run directly from this package directory:

```bash
node packages/mcp-kit/examples/basic.mjs
```

```js
import { createMcpToolkit } from '@agentmine/mcp-kit';

const mcp = createMcpToolkit({ name: 'demo-kit-mcp', version: '1.0.0' });

mcp.registerTool({
  name: 'sum_numbers',
  description: 'Adds two finite numbers deterministically at $0',
  inputSchema: {
    type: 'object',
    required: ['a', 'b'],
    properties: { a: { type: 'number' }, b: { type: 'number' } },
  },
  handler: ({ a, b }) => ({ sum: a + b }),
});

const init = await mcp.handleJsonRpc({ jsonrpc: '2.0', id: 1, method: 'initialize' });
const call = await mcp.handleJsonRpc({
  jsonrpc: '2.0',
  id: 2,
  method: 'tools/call',
  params: { name: 'sum_numbers', arguments: { a: 19, b: 23 } },
});

console.log({
  protocolVersion: init.result.protocolVersion,
  tools: mcp.listTools().map((t) => t.name),
  result: call.result.structuredContent,
});
```

## Exported API (2)

| Export | Type |
|---|---|
| `MCP_PROTOCOL_VERSION` | string |
| `createMcpToolkit` | function |

## Testing

```bash
node --test packages/mcp-kit/test/*.test.mjs
```
