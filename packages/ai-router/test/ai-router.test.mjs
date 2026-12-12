import test from 'node:test';
import assert from 'node:assert/strict';
import {
  assertNonAutoregressiveL2Model,
  createLayeredRouter,
  createModelRegistry,
} from '../src/index.mjs';

test('ai-router enforces strict L2 non-autoregressive boundary', () => {
  assert.equal(assertNonAutoregressiveL2Model('jev-decisions-v1'), true);
  assert.equal(assertNonAutoregressiveL2Model('bge-embed-small'), true);
  assert.throws(() => assertNonAutoregressiveL2Model('gemini-3.5-flash-lite'), /Layer-2 boundary violation/);
  assert.throws(() => assertNonAutoregressiveL2Model('gpt-5-mini'), /Layer-2 boundary violation/);
});

test('ai-router supports L1 -> L2 -> L3 failover, semantic cache, and L3 -> L1 distillation', async () => {
  const router = createLayeredRouter({ dailyL3BudgetUsd: 0.5, dailyL3CallCap: 5 });

  // First call fails on primary provider, succeeds on backup, and distills a Layer-1 rule
  const r1 = await router.execute({
    taskName: 'classify_domain',
    input: { url: 'https://x.com/test' },
    l1Fn: () => ({ handled: false }),
    l3Providers: [
      { providerId: 'flaky', fn: async () => { throw new Error('503'); }, estimatedCostUsd: 0.01 },
      {
        providerId: 'gemini',
        fn: async () => ({
          result: { platform: 'x' },
          costUsd: 0.005,
          tokensUsed: 600,
          distilledL1Fn: (inp) => (inp?.url?.includes('x.com') ? { handled: true, result: { platform: 'x' } } : { handled: false }),
        }),
        estimatedCostUsd: 0.005,
      },
    ],
  });
  assert.equal(r1.layer, 'L3');
  assert.equal(r1.providerId, 'gemini');

  // Second call on a different x.com URL hits L1_DISTILLED at $0!
  const r2 = await router.execute({
    taskName: 'classify_domain',
    input: { url: 'https://x.com/another' },
    l3Providers: [{ providerId: 'gemini', fn: async () => { throw new Error('Should not call L3!'); } }],
  });
  assert.equal(r2.layer, 'L1_DISTILLED');
  assert.equal(r2.costUsd, 0);

  const metrics = router.getMetrics();
  assert.equal(metrics.distilledHits, 1);
  assert.equal(metrics.l3Calls, 1);
  assert.ok(metrics.estimatedTokensSaved >= 1800);
});

test('ModelRegistry ranks models by Elo-per-dollar value score', () => {
  const reg = createModelRegistry();
  const ranked = reg.rankByValue({ layer: 'L3' });
  assert.ok(ranked.length >= 3);
  assert.ok(ranked[0].valueScore >= ranked[1].valueScore);
});
