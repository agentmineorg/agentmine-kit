import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  AutonomyModeController,
  CausalAuditLedger,
  createRbacEngine,
  DecisionLadder,
  sanitizeUiPatch,
} from '../src/index.mjs';

test('DecisionLadder prioritizes L1 -> L2 -> L3 and enforces daily L3 budget cap', async () => {
  const ladder = new DecisionLadder({ dailyL3CallCap: 1, dailyL3BudgetUsd: 0.05 });

  const r1 = await ladder.escalate({
    taskName: 'classify_intent',
    l1Fn: () => ({ handled: true, result: 'shortcut_1tap' }),
    l3Fn: () => { throw new Error('Should never reach L3'); },
  });
  assert.equal(r1.layer, 'L1');
  assert.equal(r1.costUsd, 0);

  const r2 = await ladder.escalate({
    taskName: 'score_variant',
    cacheKey: 'k1',
    l2Fn: async () => ({ confidence: 0.92, costUsd: 0.0005, result: 'pick_a' }),
  });
  assert.equal(r2.layer, 'L2');

  const rCache = await ladder.escalate({ taskName: 'score_variant', cacheKey: 'k1' });
  assert.equal(rCache.layer, 'CACHE');

  const r3 = await ladder.escalate({
    taskName: 'creative_script',
    estimatedL3CostUsd: 0.02,
    l3Fn: async () => ({ costUsd: 0.02, result: 'script_ok' }),
  });
  assert.equal(r3.layer, 'L3');

  await assert.rejects(
    () => ladder.escalate({ taskName: 'creative_script_2', estimatedL3CostUsd: 0.02, l3Fn: async () => 'x' }),
    (err) => err.code === 'L3_BUDGET_CAP'
  );
});

test('CausalAuditLedger persists Glass-Box entries with timestamps and causal links', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'autonomy-ledger-'));
  const filePath = path.join(tmpDir, 'ledger.json');
  const ledger = new CausalAuditLedger({ filePath });

  ledger.record({
    title: 'Removed cursor:pointer from video stage',
    causalLink: 'Firefox Android painted orange tap highlight over full video',
    layer: 'L1',
  });

  const reloaded = new CausalAuditLedger({ filePath });
  const res = reloaded.list({ query: 'Firefox' });
  assert.equal(res.total, 1);
  assert.ok(res.items[0].detected_at);
  assert.ok(res.items[0].resolved_at);
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

test('sanitizeUiPatch blocks executable XSS payloads and allows declarative settings', () => {
  assert.throws(() => sanitizeUiPatch({ defaults: { x: '<script>alert(1)</script>' } }), /unsafe/i);
  const safe = sanitizeUiPatch({ density: 'compact', defaults: { resolution: '360p', count: 1 } });
  assert.deepEqual(safe, { density: 'compact', defaults: { resolution: '360p', count: 1 } });
});

test('AutonomyModeController and RBAC enforce role permissions cleanly', () => {
  const mode = new AutonomyModeController('approval');
  assert.equal(mode.requiresHumanApproval(), true);
  mode.setMode('autonomous');
  assert.equal(mode.canExecuteAutomatically(), true);

  const rbac = createRbacEngine([
    { id: 'owner', label: 'Owner', permissions: ['*'] },
    { id: 'viewer', label: 'Viewer', permissions: ['clips:read'] },
  ]);
  assert.equal(rbac.hasPermission('owner', 'gpu:stop'), true);
  assert.equal(rbac.hasPermission('viewer', 'gpu:stop'), false);
  assert.throws(() => rbac.assertPermission('viewer', 'gpu:stop'), (e) => e.statusCode === 403);
});
