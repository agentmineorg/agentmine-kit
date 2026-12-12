import {
  analyzeTokenTelemetry,
  buildCompactHandoffMarkdown,
  estimateTokens,
  formatTokenCount,
} from '../src/index.mjs';

const t0 = Date.now() - 12 * 60_000;
const report = analyzeTokenTelemetry([
  { inputTokens: 35_000, cacheReadTokens: 29_000, outputTokens: 900, timestampMs: t0 },
  { inputTokens: 52_000, cacheReadTokens: 44_000, outputTokens: 1_100, timestampMs: t0 + 90_000 },
  { inputTokens: 78_000, cacheReadTokens: 66_000, outputTokens: 1_400, timestampMs: t0 + 180_000 },
]);

const handoff = buildCompactHandoffMarkdown({
  objective: 'Launch Kit Playground v2',
  completed: ['Hardened 16 packages', 'Added 100 unit & security tests'],
  nextSteps: ['Deploy live', 'Inspect mobile screenshots'],
  keyFiles: ['packages/framework/src/index.mjs'],
});

console.log({
  currentContext: formatTokenCount(report.currentContextTokens),
  cacheHitPct: report.overallCacheHitPct,
  healthScore: report.healthScore,
  recommendation: report.recommendation,
  handoffTokens: estimateTokens(handoff),
});
