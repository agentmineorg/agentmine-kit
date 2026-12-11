import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { scaffoldGoldenApp } from '../src/index.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const KIT_DIR = path.resolve(__dirname, '../../..');

test('scaffoldGoldenApp generates a golden AgentMine app passing health, versioned HTML & favicon checks', async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'am-starter-'));
  const appDir = path.join(tmpRoot, 'demo-app');
  try {
    const res = scaffoldGoldenApp({
      targetDir: appDir,
      slug: 'demo-app',
      title: 'Demo App',
      port: 4399,
      kitDir: KIT_DIR,
    });
    assert.ok(res.files.includes('public/index.html'));
    assert.ok(res.files.includes('public/favicon.svg'));
    assert.ok(res.files.includes('.githooks/pre-push'));
    assert.ok(res.files.includes('scripts/qa-founder-clone.mjs'));

    const mod = await import(path.join(appDir, 'src/server.mjs'));
    const app = mod.createAppServer();
    await new Promise((r) => app.server.listen(0, '127.0.0.1', r));
    const base = `http://127.0.0.1:${app.server.address().port}`;
    try {
      const health = await fetch(`${base}/api/health`).then((r) => r.json());
      assert.equal(health.ok, true);
      const html = await fetch(base).then((r) => r.text());
      assert.match(html, /favicon\.svg\?v=[a-f0-9]{8}/);
      assert.match(html, /styles\.css\?v=[a-f0-9]{8}/);
      assert.match(html, /ui-subtab-bar/);
      assert.match(html, /data-api-keys-panel="true"/);
    } finally {
      await app.close();
    }
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});
