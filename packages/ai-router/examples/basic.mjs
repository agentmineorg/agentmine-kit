import {
  createLayeredRouter,
  createModelRegistry,
  assertNonAutoregressiveL2Model,
} from '../src/index.mjs';

const router = createLayeredRouter({ dailyL3BudgetUsd: 0.5, dailyL3CallCap: 10 });
const registry = createModelRegistry();

// Verify L2 boundary accepts true classifiers and rejects autoregressive LLMs
assertNonAutoregressiveL2Model('jev-decisions-v1');

// 1) First call escalates to L3 and distills a deterministic L1 rule
const first = await router.execute({
  taskName: 'classify_priority',
  input: { title: 'Production DB outage' },
  l1Fn: () => ({ handled: false }),
  l3Providers: [
    {
      providerId: 'gemini',
      estimatedCostUsd: 0.008,
      fn: async () => ({
        result: { priority: 'P0' },
        distilledL1Fn: (inp) =>
          /outage/i.test(inp?.title || '') ? { handled: true, result: { priority: 'P0' } } : { handled: false },
      }),
    },
  ],
});

// 2) Repeat call runs at $0 via distilled Layer 1
const second = await router.execute({
  taskName: 'classify_priority',
  input: { title: 'Cache outage in us-east' },
});

console.log({
  firstLayer: first.layer,
  secondLayer: second.layer,
  topValueModel: registry.rankByValue({ layer: 'L3' })[0]?.id,
  metrics: router.getMetrics(),
});
