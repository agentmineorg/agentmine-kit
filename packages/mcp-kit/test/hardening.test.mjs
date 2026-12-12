import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { createMcpToolkit } from '../src/index.mjs';

test('mcp-kit validates inputSchema required fields, types, enums, and additionalProperties', async () => {
  const mcp = createMcpToolkit({ name: 'strict-mcp', version: '2.0.0' });
  mcp.registerTool({
    name: 'deploy',
    inputSchema: {
      type: 'object',
      required: ['env'],
      additionalProperties: false,
      properties: {
        env: { type: 'string', enum: ['staging', 'prod'] },
        replicas: { type: 'number' },
      },
    },
    handler: ({ env, replicas = 1 }) => ({ deployed: env, replicas }),
  });

  // Missing required field
  const r1 = await mcp.handleJsonRpc({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'deploy', arguments: {} } });
  assert.equal(r1.error.code, -32602);

  // Invalid enum value
  const r2 = await mcp.handleJsonRpc({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'deploy', arguments: { env: 'dev' } } });
  assert.equal(r2.error.code, -32602);

  // Unknown additional property
  const r3 = await mcp.handleJsonRpc({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'deploy', arguments: { env: 'prod', extra: true } } });
  assert.equal(r3.error.code, -32602);

  // Valid call
  const r4 = await mcp.handleJsonRpc({ jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'deploy', arguments: { env: 'prod', replicas: 3 } } });
  assert.equal(r4.result.structuredContent.deployed, 'prod');
});

test('mcp-kit supports batch JSON-RPC, resources, prompts, tool timeouts, and unregisterTool', async () => {
  const mcp = createMcpToolkit({ name: 'full-mcp', defaultToolTimeoutMs: 30 });
  mcp.registerTool({
    name: 'slow',
    handler: async () => {
      await new Promise((r) => setTimeout(r, 120));
      return 'done';
    },
  });
  mcp.registerResource({ uri: 'kit://docs', name: 'Docs', mimeType: 'text/markdown', read: () => '# Hello' });
  mcp.registerPrompt({ name: 'audit', description: 'Audit code', render: ({ target }) => `Audit ${target}` });

  const batch = await mcp.handleJsonRpc([
    { jsonrpc: '2.0', id: 1, method: 'initialize' },
    { jsonrpc: '2.0', method: 'notifications/initialized' },
    { jsonrpc: '2.0', id: 2, method: 'resources/read', params: { uri: 'kit://docs' } },
    { jsonrpc: '2.0', id: 3, method: 'prompts/get', params: { name: 'audit', arguments: { target: 'auth' } } },
    { jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'slow', arguments: {} } },
  ]);
  assert.equal(batch.length, 4); // notification omitted
  assert.ok(batch[0].result.capabilities.resources);
  assert.ok(batch[0].result.capabilities.prompts);
  assert.equal(batch[1].result.contents[0].text, '# Hello');
  assert.equal(batch[2].result.messages[0].content.text, 'Audit auth');
  assert.equal(batch[3].result.isError, true);
  assert.equal(batch[3].result.structuredContent.code, 'TOOL_TIMEOUT');

  assert.equal(mcp.unregisterTool('slow'), true);
  assert.equal(mcp.listTools().length, 0);
});

test('mcp-kit attachStdio rejects oversized lines without crashing', async () => {
  const mcp = createMcpToolkit();
  const stdin = new EventEmitter();
  const lines = [];
  const stdout = { write: (s) => lines.push(JSON.parse(s.trim())) };
  const detach = mcp.attachStdio(stdin, stdout, {}, { maxLineBytes: 64 });
  stdin.emit('data', `${'x'.repeat(100)}\n`);
  await new Promise((r) => setTimeout(r, 10));
  detach();
  assert.equal(lines[0].error.code, -32600);
});
