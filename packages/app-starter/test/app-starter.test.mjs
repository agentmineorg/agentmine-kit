import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  DAY1_ROLES,
  resolvePasskeyRpId,
  resolveTenantPath,
  scaffoldFrameworkApp,
  scaffoldGoldenApp,
} from '../src/index.mjs';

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

test('scaffoldFrameworkApp generates a minimal ~35-line @agentmine/framework app passing full-stack CRUD & versioned HTML', async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'am-fw-starter-'));
  const appDir = path.join(tmpRoot, 'mini-app');
  try {
    const res = scaffoldFrameworkApp({
      targetDir: appDir,
      slug: 'mini-app',
      title: 'Mini App',
      port: 4398,
      kitDir: KIT_DIR,
    });
    assert.ok(res.files.includes('src/server.mjs'));
    assert.equal(res.files.length, 6);

    const mod = await import(path.join(appDir, 'src/server.mjs'));
    const app = await mod.createApp({ backend: 'memory', dataDir: null, port: 0 });
    const running = await app.start(0);
    try {
      const health = await fetch(`${running.url}/api/health`).then((r) => r.json());
      assert.equal(health.ok, true);
      const html = await fetch(running.url).then((r) => r.text());
      assert.match(html, /favicon\.svg\?v=[a-f0-9]{8}/);
      const list = await fetch(`${running.url}/api/collections/items`).then((r) => r.json());
      assert.equal(list.totalRows, 1);
    } finally {
      await running.close();
    }
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('Day-1 multi-user helpers isolate tenant paths, reject traversal, and compute shared passkey rpId', async () => {
  assert.deepEqual([...DAY1_ROLES], ['guest', 'user', 'operator', 'owner']);
  const aProof = resolveTenantPath('/tmp/am-data', 'alice', 'proofs', 'sync.jpg');
  const bProof = resolveTenantPath('/tmp/am-data', 'bob', 'proofs', 'sync.jpg');
  assert.notEqual(aProof, bProof);
  assert.ok(aProof.endsWith('/users/alice/proofs/sync.jpg'));
  assert.ok(bProof.endsWith('/users/bob/proofs/sync.jpg'));
  assert.throws(() => resolveTenantPath('/tmp/am-data', '../owner', 'proofs', 'sync.jpg'));
  assert.throws(() => resolveTenantPath('/tmp/am-data', 'alice', 'unknown', 'x'));
  assert.equal(resolvePasskeyRpId('app-a.example.com', 'example.com'), 'example.com');
  assert.equal(resolvePasskeyRpId('127.0.0.1:4320', 'example.com'), 'localhost');
  assert.equal(resolvePasskeyRpId('solo.example.org', ''), 'solo.example.org');

  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'am-day1-'));
  const appDir = path.join(tmpRoot, 'day1-app');
  try {
    scaffoldGoldenApp({ targetDir: appDir, slug: 'day1-app', title: 'Day 1 App', port: 4397, kitDir: KIT_DIR });
    const mod = await import(path.join(appDir, 'src/server.mjs'));
    const app = mod.createAppServer();
    await new Promise((r) => app.server.listen(0, '127.0.0.1', r));
    const base = `http://127.0.0.1:${app.server.address().port}`;
    try {
      const cfg = await fetch(`${base}/api/auth/config`).then((r) => r.json());
      assert.equal(cfg.ok, true);
      assert.equal(cfg.demoEnabled, true);
      assert.deepEqual(cfg.roles, ['guest', 'user', 'operator', 'owner']);
      assert.equal(cfg.passkeyRpId, 'localhost');
      const demo = await fetch(`${base}/api/auth/demo`, { method: 'POST' }).then((r) => r.json());
      assert.equal(demo.ok, true);
      assert.equal(demo.demoSandbox, true);
      assert.equal(demo.user.role, 'guest');
    } finally {
      await app.close();
    }
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});
