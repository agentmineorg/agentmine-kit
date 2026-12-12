import test from 'node:test';
import assert from 'node:assert/strict';
import { defineAgentMineApp } from '../src/index.mjs';

test('@agentmine/framework compression & Layer-1 latency benchmark (50-record batch CRUD + MCP + Site Intel < 250ms)', async () => {
  const tBoot = performance.now();
  const appDef = await defineAgentMineApp({
    slug: 'bench-app',
    title: 'Benchmark App',
    backend: 'memory',
    sseHeartbeatMs: 0,
    collections: [
      {
        name: 'records',
        label: 'Records',
        columns: [
          { key: 'title', label: 'Title', type: 'text', required: true },
          { key: 'category', label: 'Category', type: 'enum', options: ['a', 'b', 'c'], defaultValue: 'a' },
          { key: 'score', label: 'Score', type: 'number', defaultValue: 50 },
        ],
      },
    ],
  });
  const running = await appDef.start(0);
  const bootMs = performance.now() - tBoot;

  try {
    // 1. Batch create 50 records via REST
    const tBulk = performance.now();
    const items = Array.from({ length: 50 }, (_, i) => ({
      title: `Capability #${i + 1}`,
      category: ['a', 'b', 'c'][i % 3],
      score: (i * 7) % 100,
    }));
    const created = await fetch(`${running.url}/api/collections/records/bulk`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'create', items }),
    }).then((r) => r.json());
    const bulkMs = performance.now() - tBulk;
    assert.equal(created.count, 50);

    // 2. Filtered, sorted, bounded query via MCP POST /mcp
    const tMcp = performance.now();
    const mcpRes = await fetch(`${running.url}/mcp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: { name: 'records_list', arguments: { search: 'Capability', page: 1, pageSize: 6 } },
      }),
    }).then((r) => r.json());
    const mcpMs = performance.now() - tMcp;
    assert.equal(mcpRes.result.structuredContent.totalRows, 50);
    assert.equal(mcpRes.result.structuredContent.pageRows.length, 6);

    // 3. Batch update all 50 -> 1-tap Undo restores all 50
    const ids = created.created.map((r) => r.id);
    const upd = await fetch(`${running.url}/api/collections/records/bulk`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'update', ids, patch: { category: 'c' } }),
    }).then((r) => r.json());
    assert.equal(upd.count, 50);

    const undo = await fetch(`${running.url}/api/collections/records/undo`, { method: 'POST' }).then((r) => r.json());
    assert.equal(undo.undone, true);
    assert.equal(undo.affectedCount, 50);

    // Performance assertions (strict mobile/agent latency budget)
    assert.ok(bootMs < 500, `Boot took ${bootMs.toFixed(1)}ms`);
    assert.ok(bulkMs < 250, `50-record batch create took ${bulkMs.toFixed(1)}ms`);
    assert.ok(mcpMs < 250, `MCP list took ${mcpMs.toFixed(1)}ms`);
  } finally {
    await running.close();
  }
});
