import test from 'node:test';
import assert from 'node:assert/strict';
import { defineAgentMineApp } from '../src/index.mjs';

test('@agentmine/framework composes full-stack CRUD, bulk ops, undo, RBAC, Site Intelligence, SSR, and /llms.txt in minimal config', async () => {
  const appDef = await defineAgentMineApp({
    slug: 'demo-framework',
    title: 'Demo Framework',
    description: 'Minimal-token full-stack AgentMine app',
    backend: 'memory',
    sseHeartbeatMs: 0,
    collections: [
      {
        name: 'tasks',
        label: 'Tasks',
        singularLabel: 'Task',
        tab: 'tasks',
        columns: [
          { key: 'title', label: 'Title', type: 'text', required: true },
          { key: 'status', label: 'Status', type: 'enum', options: ['open', 'done'], defaultValue: 'open' },
        ],
        seedItems: [{ title: 'Ship framework', status: 'open' }],
      },
    ],
  });

  const running = await appDef.start(0);
  try {
    // 1. Health & agent discovery
    const health = await fetch(`${running.url}/api/health`).then((r) => r.json());
    assert.equal(health.ok, true);
    assert.ok(health.packages.includes('@agentmine/crud-store'));

    const llms = await fetch(`${running.url}/llms.txt`).then((r) => r.text());
    assert.match(llms, /# Demo Framework/);

    // 2. SSR am_ui pre-paint + SHA-256 versioned assets
    const html = await fetch(`${running.url}/`, { headers: { Cookie: 'am_ui=light%7Cgoogle%7Cleft' } }).then((r) => r.text());
    assert.match(html, /data-skin="google" data-theme="light" data-hand="left"/);
    assert.match(html, /\/favicon\.svg\?v=[a-f0-9]{8}/);
    assert.match(html, /\/kit\/ui-shell\/tokens\.css\?v=[a-f0-9]{8}/);
    assert.match(html, /\/app-boot\.js\?v=[a-f0-9]{8}/);

    // 3. Single + Batch CRUD + Undo + RBAC enforcement
    const created = await fetch(`${running.url}/api/collections/tasks`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: 'Extract libs', status: 'open' }),
    }).then((r) => r.json());
    assert.equal(created.ok, true);

    // Viewer role cannot delete (RBAC enforced!)
    const forbidden = await fetch(`${running.url}/api/collections/tasks/${created.item.id}`, {
      method: 'DELETE',
      headers: { 'X-User-Role': 'viewer' },
    });
    assert.equal(forbidden.status, 403);

    // Batch update + Undo
    const listed = await fetch(`${running.url}/api/collections/tasks`).then((r) => r.json());
    assert.equal(listed.totalRows, 2);

    const bulkRes = await fetch(`${running.url}/api/collections/tasks/bulk`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'update', ids: listed.pageRows.map((r) => r.id), patch: { status: 'done' } }),
    }).then((r) => r.json());
    assert.equal(bulkRes.count, 2);

    const undoRes = await fetch(`${running.url}/api/collections/tasks/undo`, { method: 'POST' }).then((r) => r.json());
    assert.equal(undoRes.undone, true);

    // 4. Site Intelligence extractor & time-series snapshot
    const ext = await fetch(`${running.url}/api/intelligence/extract`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url: 'https://x.com/home', text: '@agentmine launched 12.5K views 410 likes 32 replies' }),
    }).then((r) => r.json());
    assert.equal(ext.ok, true);
    assert.equal(ext.platform, 'x');
    assert.equal(ext.items[0].stats.views, 12500);

    // 5. Telemetry confirms 100% L1 $0 execution
    const tel = await fetch(`${running.url}/api/telemetry`).then((r) => r.json());
    assert.equal(tel.router.l3Calls, 0);
    assert.equal(tel.router.zeroCostRatioPct, 100);

    // 6. Auto-generated Streamable HTTP MCP endpoint (/mcp)
    const mcpList = await fetch(`${running.url}/mcp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
    }).then((r) => r.json());
    const toolNames = mcpList.result.tools.map((t) => t.name);
    assert.ok(toolNames.includes('tasks_list'));
    assert.ok(toolNames.includes('tasks_bulk'));
    assert.ok(toolNames.includes('site_intel_extract'));

    const mcpCall = await fetch(`${running.url}/mcp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'tasks_list', arguments: { pageSize: 5 } } }),
    }).then((r) => r.json());
    assert.equal(mcpCall.result.structuredContent.totalRows, 2);
  } finally {
    await running.close();
  }
});
