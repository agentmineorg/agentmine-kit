import test from 'node:test';
import assert from 'node:assert/strict';
import {
  estimateTokens,
  estimateSessionCostUsd,
  analyzeTokenTelemetry,
  buildCompactHandoffMarkdown,
} from '../src/index.mjs';

test('context-guard detects TTL-expired cold cache drops and forecasts remaining turns', () => {
  const t0 = 1_700_000_000_000;
  const report = analyzeTokenTelemetry([
    { inputTokens: 40_000, cacheReadTokens: 32_000, outputTokens: 800, timestampMs: t0 },
    { inputTokens: 60_000, cacheReadTokens: 48_000, outputTokens: 900, timestampMs: t0 + 60_000 },
    // 10-minute idle gap > 5-minute TTL -> cold drop attributed to TTL expiry
    { inputTokens: 80_000, cacheReadTokens: 2_000, outputTokens: 1_000, timestampMs: t0 + 11 * 60_000 },
  ]);

  assert.equal(report.coldCacheDrops, 1);
  assert.equal(report.ttlExpiredDrops, 1);
  assert.equal(report.avgGrowthPerTurn, 20_000);
  assert.equal(report.projectedTurnsToCritical, 12);
  assert.ok(report.estimatedCostUsd > 0);
  assert.ok(report.cacheSavingsUsd > 0);
});

test('context-guard estimates tokens, computes cost savings, and enforces handoff token budget + dedupe', () => {
  assert.equal(estimateTokens(''), 0);
  assert.ok(estimateTokens('Hello world this is a token estimate test.') >= 6);

  const cost = estimateSessionCostUsd([{ inputTokens: 1_000_000, cacheReadTokens: 800_000, outputTokens: 100_000 }]);
  assert.ok(cost.cacheSavingsUsd > 0.5);

  const brief = buildCompactHandoffMarkdown({
    objective: 'Ship framework',
    completed: ['Item A', 'Item A', 'Item B'],
    nextSteps: Array.from({ length: 40 }, (_, i) => `Detailed next step number ${i} with lots of context text here`),
    maxTokens: 80,
  });
  assert.equal(brief.split('Item A').length - 1, 1);
  assert.ok(brief.includes('Truncated to stay within 80-token handoff budget'));
});
