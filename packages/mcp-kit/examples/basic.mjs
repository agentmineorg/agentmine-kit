import { createMcpToolkit } from '../src/index.mjs';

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
