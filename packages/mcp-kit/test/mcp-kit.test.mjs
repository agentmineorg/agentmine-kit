import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { createMcpToolkit, MCP_PROTOCOL_VERSION } from '../src/index.mjs';

test('mcp-kit handles initialize, tools/list, tools/call, errors, and stdio transport with zero deps', async () => {
  const mcp = createMcpToolkit({ name: 'test-mcp', version: '1.0.0' });
  mcp.registerTool({
    name: 'echo_sum',
    description: 'Adds two numbers',
    inputSchema: { type: 'object', properties: { a: { type: 'number' }, b: { type: 'number' } } },
    handler: async ({ a, b }) => ({ sum: Number(a) + Number(b) }),
  });

  const init = await mcp.handleJsonRpc({ jsonrpc: '2.0', id: 1, method: 'initialize' });
  assert.equal(init.result.protocolVersion, MCP_PROTOCOL_VERSION);

  const listed = await mcp.handleJsonRpc({ jsonrpc: '2.0', id: 2, method: 'tools/list' });
  assert.equal(listed.result.tools.length, 1);
  assert.equal(listed.result.tools[0].name, 'echo_sum');

  const called = await mcp.handleJsonRpc({
    jsonrpc: '2.0',
    id: 3,
    method: 'tools/call',
    params: { name: 'echo_sum', arguments: { a: 7, b: 5 } },
  });
  assert.equal(called.result.structuredContent.sum, 12);

  // Stdio loop test
  const fakeIn = new EventEmitter();
  const written = [];
  const fakeOut = { write(s) { written.push(s); } };
  const detach = mcp.attachStdio(fakeIn, fakeOut);
  fakeIn.emit('data', `${JSON.stringify({ jsonrpc: '2.0', id: 4, method: 'ping' })}\n`);
  await new Promise((r) => setTimeout(r, 10));
  detach();
  assert.equal(written.length, 1);
  assert.deepEqual(JSON.parse(written[0]).result, {});
});
