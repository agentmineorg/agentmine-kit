import { defineAgentMineApp } from '../src/index.mjs';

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
