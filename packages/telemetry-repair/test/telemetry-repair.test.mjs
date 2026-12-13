import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  TELEMETRY_CATEGORIES,
  createRepairBatcher,
  detectBrowserPlatform,
  dispatchToAntigravity,
  redactTelemetryText,
  sanitizeTelemetryEvent,
} from '../src/index.mjs';

test('@agentmine/telemetry-repair: redacts secrets/PII & detects Android Quetta', () => {
  const clean = redactTelemetryText(
    'Failed Bearer abb_usr_ws_12345678_secretsecretsecretsecret for alice@example.com with sk-1234567890abcdef123456'
  );
  assert.ok(!clean.includes('abb_usr_'));
  assert.ok(!clean.includes('alice@example.com'));
  assert.ok(!clean.includes('sk-123456'));

  const plat = detectBrowserPlatform(
    'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Quetta/1.4.0 Chrome/128.0.0.0 Mobile Safari/537.36'
  );
  assert.equal(plat.os, 'Android');
  assert.equal(plat.browser, 'Quetta');
  assert.equal(plat.isAndroid, true);
  assert.equal(plat.isMobile, true);
});

test('@agentmine/telemetry-repair: deduplicates, batches to disk, and dispatches to Antigravity ConversationService', async () => {
  const tmpInbox = fs.mkdtempSync(path.join(os.tmpdir(), 'am-tel-test-'));
  const receivedCalls = [];
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      receivedCalls.push({ url: req.url, csrf: req.headers['x-antigravity-csrf-token'], body: JSON.parse(body || '{}') });
      if (req.url.endsWith('/CreateConversation')) {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ conversation: { id: 'conv_autorepair_1' } }));
      } else {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ id: 'conv_autorepair_1' }));
      }
    });
  });

  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const { port } = server.address();

  try {
    const batcher = createRepairBatcher({
      app: 'agentmine-browser-bridge',
      version: '3.1.0',
      config: {
        adapter: 'antigravity',
        inboxRoot: tmpInbox,
        autoDispatch: true,
        antigravity: {
          lsAddress: `127.0.0.1:${port}`,
          csrfToken: 'csrf_test_tok',
          projectId: 'proj_autorepair',
          conversationGroupId: 'auto-repair',
          model: 'flash',
          tags: ['auto-repair'],
        },
      },
    });

    // Duplicate runtime error (3x) + UX rage click (1x) + tab eviction (1x)
    batcher.ingest([
      sanitizeTelemetryEvent({ category: TELEMETRY_CATEGORIES.RUNTIME_ERROR, severity: 'error', message: 'TypeError: Cannot read properties of null at line 42', target: 'app.mjs:42' }),
      sanitizeTelemetryEvent({ category: TELEMETRY_CATEGORIES.RUNTIME_ERROR, severity: 'error', message: 'TypeError: Cannot read properties of null at line 42', target: 'app.mjs:42' }),
      sanitizeTelemetryEvent({ category: TELEMETRY_CATEGORIES.RUNTIME_ERROR, severity: 'error', message: 'TypeError: Cannot read properties of null at line 42', target: 'app.mjs:42' }),
      sanitizeTelemetryEvent({ category: TELEMETRY_CATEGORIES.UX_RAGE_CLICK, severity: 'warn', message: 'User rage-clicked button#save (3x in 1.5s)', target: 'button#save' }),
      sanitizeTelemetryEvent({ category: TELEMETRY_CATEGORIES.TAB_EVICTION, severity: 'warn', message: 'Page evicted by browser', platform: 'Android Quetta (Mobile)' }),
    ]);

    assert.equal(batcher.pendingCount(), 3);
    const out = await batcher.flushBatch({ dispatch: true });
    assert.ok(out?.batch?.diskPath);
    assert.ok(fs.existsSync(out.batch.diskPath));
    assert.equal(out.batch.totalEvents, 5);
    assert.equal(out.batch.issues.length, 3);
    assert.equal(out.batch.issues[0].count, 3);
    assert.equal(out.dispatchResult.ok, true);
    assert.equal(out.dispatchResult.conversationId, 'conv_autorepair_1');
    assert.equal(receivedCalls.length, 2);
    assert.equal(receivedCalls[0].body.projectId, 'proj_autorepair');
    assert.ok(receivedCalls[0].body.tags.includes('auto-repair'));
    assert.equal(receivedCalls[1].body.annotations.conversationGroupId, 'auto-repair');

    // Direct helper without env returns clean skipped status
    const skipped = await dispatchToAntigravity(out.batch, { lsAddress: '', csrfToken: '' });
    assert.equal(skipped.skipped, true);
  } finally {
    server.close();
    fs.rmSync(tmpInbox, { recursive: true, force: true });
  }
});
