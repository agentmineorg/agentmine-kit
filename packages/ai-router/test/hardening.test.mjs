import test from 'node:test';
import assert from 'node:assert/strict';
import {
  assertNonAutoregressiveL2Model,
  createLayeredRouter,
  createModelRegistry,
  stableStringify,
} from '../src/index.mjs';

test('assertNonAutoregressiveL2Model blocks expanded autoregressive families and allows true classifiers/embeddings', () => {
  for (const bad of ['gemini-3.5-flash-lite', 'gpt-4o-mini', 'claude-3-5-sonnet', 'mistral-large', 'grok-3', 'o4-mini']) {
    assert.throws(() => assertNonAutoregressiveL2Model(bad), (err) => err.code === 'L2_BOUNDARY_VIOLATION');
  }
  for (const good of ['jev-decisions-v1', 'text-embedding-004', 'gemini-embedding-001', 'bge-reranker-large', 'deberta-v3-small']) {
    assert.equal(assertNonAutoregressiveL2Model(good), true);
  }
});

test('createLayeredRouter uses canonical cache keys, LRU eviction, TTL, and UTC daily budget rollover', async () => {
  let fakeNow = Date.parse('2026-12-12T23:59:00Z');
  let calls = 0;
  const router = createLayeredRouter({
    dailyL3CallCap: 2,
    dailyL3BudgetUsd: 0.05,
    maxCacheEntries: 2,
    cacheTtlMs: 60_000,
    nowFn: () => fakeNow,
  });

  const prov = [{ providerId: 'gemini', estimatedCostUsd: 0.01, fn: async (inp) => ({ result: `ok:${++calls}`, input: inp }) }];

  // Key-order independent semantic cache hit
  const a1 = await router.execute({ taskName: 't', input: { b: 2, a: 1 }, l3Providers: prov });
  const a2 = await router.execute({ taskName: 't', input: { a: 1, b: 2 }, l3Providers: prov });
  assert.equal(a1.layer, 'L3');
  assert.equal(a2.layer, 'L3_CACHE');
  assert.equal(calls, 1);

  // Second unique call hits daily cap of 2
  await router.execute({ taskName: 't', input: { c: 3 }, l3Providers: prov });
  await assert.rejects(
    () => router.execute({ taskName: 't', input: { d: 4 }, l3Providers: prov }),
    (err) => err.code === 'L3_BUDGET_CAP'
  );

  // Roll over to next UTC day -> daily budget resets cleanly!
  fakeNow = Date.parse('2026-12-13T00:01:00Z');
  const nextDay = await router.execute({ taskName: 't', input: { d: 4 }, l3Providers: prov });
  assert.equal(nextDay.layer, 'L3');
  assert.equal(router.getMetrics().cacheSize <= 2, true);
});

test('stableStringify handles circular objects and BigInt safely, and ModelRegistry enforces L2 guard', () => {
  const obj = { z: 1n, a: 2 };
  obj.self = obj;
  assert.equal(stableStringify(obj), '{"a":2,"self":"[Circular]","z":"1n"}');

  const reg = createModelRegistry();
  assert.throws(() => reg.upsert({ id: 'claude-sonnet-4', layer: 'L2' }), (err) => err.code === 'L2_BOUNDARY_VIOLATION');
});
