import test from 'node:test';
import assert from 'node:assert/strict';
import {
  analyzeTokenTelemetry,
  buildCompactHandoffMarkdown,
  formatTokenCount,
} from '../src/index.mjs';

test('context-guard computes KV cache hit rate, cold drops, health score, and handoff brief', () => {
  const report = analyzeTokenTelemetry([
    { inputTokens: 40_000, cacheReadTokens: 35_000, outputTokens: 1_200 },
    { inputTokens: 85_000, cacheReadTokens: 78_000, outputTokens: 1_500 },
    { inputTokens: 140_000, cacheReadTokens: 10_000, outputTokens: 1_800 }, // cold-cache drop!
  ]);
  assert.equal(report.coldCacheDrops, 1);
  assert.equal(report.uncachedRefillWaste, 130_000);
  assert.equal(report.severity, 'warn');
  assert.equal(report.recommendation, 'compact');
  assert.ok(report.healthScore < 80);
  assert.equal(formatTokenCount(140_000), '140.0K');

  const md = buildCompactHandoffMarkdown({
    objective: 'Finish Wave 4',
    workspace: '/home/vuos/.gemini/antigravity/scratch/agentmine-kit',
    completed: ['Extracted 23 packages'],
    nextSteps: ['Push to GitHub'],
    keyFiles: ['packages/framework/src/index.mjs'],
  });
  assert.match(md, /# Session Handoff/);
  assert.match(md, /Extracted 23 packages/);
});
