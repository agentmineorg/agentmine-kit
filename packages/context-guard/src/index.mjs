/**
 * @agentmine/context-guard — Zero-Dependency Layer-1 ($0) Token Budget,
 * Context Occupancy, KV Prompt-Cache Telemetry & Clean Handoff Synthesizer.
 *
 * Extracted from agy-context-autopilot (src/transcript-analyzer.mjs & src/handoff.mjs).
 */

export const DEFAULT_THRESHOLDS = Object.freeze({
  warnTokens: 120_000,
  highTokens: 200_000,
  criticalTokens: 320_000,
  cacheTtlMinutes: 5,
});

export function formatTokenCount(n) {
  const num = Math.max(0, Math.round(Number(n) || 0));
  if (num >= 1_000_000) return `${(num / 1_000_000).toFixed(2)}M`;
  if (num >= 1_000) return `${(num / 1_000).toFixed(1)}K`;
  return String(num);
}

/**
 * Analyzes an array of turn telemetry records:
 *   `{ inputTokens, cacheReadTokens, outputTokens, timestampMs }`
 * Computes current/peak occupancy, KV cache hit rate, cold-cache drop waste,
 * 0-100 health score, severity, and action recommendation (`continue` | `compact` | `handoff`).
 */
export function analyzeTokenTelemetry(turns = [], thresholds = DEFAULT_THRESHOLDS) {
  const cfg = { ...DEFAULT_THRESHOLDS, ...(thresholds || {}) };
  const list = Array.isArray(turns) ? turns : [];
  let totalInput = 0;
  let totalCacheRead = 0;
  let totalOutput = 0;
  let peakContextTokens = 0;
  let coldCacheDrops = 0;
  let uncachedRefillWaste = 0;

  let prevCacheRate = null;
  for (let i = 0; i < list.length; i += 1) {
    const t = list[i] || {};
    const inp = Math.max(0, Number(t.inputTokens || 0));
    const cacheRead = Math.max(0, Math.min(inp, Number(t.cacheReadTokens || 0)));
    const out = Math.max(0, Number(t.outputTokens || 0));

    totalInput += inp;
    totalCacheRead += cacheRead;
    totalOutput += out;
    if (inp > peakContextTokens) peakContextTokens = inp;

    const rate = inp > 0 ? cacheRead / inp : 0;
    if (i > 0 && prevCacheRate !== null && prevCacheRate >= 0.6 && rate < 0.25 && inp >= 20_000) {
      coldCacheDrops += 1;
      uncachedRefillWaste += inp - cacheRead;
    }
    prevCacheRate = rate;
  }

  const last = list[list.length - 1] || {};
  const currentContextTokens = Math.max(0, Number(last.inputTokens || 0));
  const overallCacheHitPct = totalInput > 0 ? Number(((totalCacheRead / totalInput) * 100).toFixed(1)) : 100;
  const lastTurnCacheHitPct =
    currentContextTokens > 0
      ? Number(((Math.min(currentContextTokens, Number(last.cacheReadTokens || 0)) / currentContextTokens) * 100).toFixed(1))
      : 100;

  let severity = 'healthy';
  let recommendation = 'continue';
  if (currentContextTokens >= cfg.criticalTokens) {
    severity = 'critical';
    recommendation = 'handoff';
  } else if (currentContextTokens >= cfg.highTokens) {
    severity = 'high';
    recommendation = 'compact';
  } else if (currentContextTokens >= cfg.warnTokens || coldCacheDrops >= 2) {
    severity = 'warn';
    recommendation = 'compact';
  }

  const occupancyPenalty = Math.min(55, Math.round((currentContextTokens / cfg.criticalTokens) * 55));
  const cachePenalty = overallCacheHitPct < 70 ? Math.round((70 - overallCacheHitPct) * 0.5) : 0;
  const dropPenalty = Math.min(20, coldCacheDrops * 8);
  const healthScore = Math.max(0, Math.min(100, 100 - occupancyPenalty - cachePenalty - dropPenalty));

  return {
    turns: list.length,
    currentContextTokens,
    peakContextTokens,
    totalInput,
    totalCacheRead,
    totalOutput,
    overallCacheHitPct,
    lastTurnCacheHitPct,
    coldCacheDrops,
    uncachedRefillWaste,
    healthScore,
    severity,
    recommendation,
  };
}

/**
 * Builds a compact, high-signal markdown handoff brief to restart a clean context with minimal token reload.
 */
export function buildCompactHandoffMarkdown({
  objective = '',
  workspace = '',
  completed = [],
  nextSteps = [],
  keyFiles = [],
  constraints = [],
} = {}) {
  const sec = (title, items) =>
    Array.isArray(items) && items.length > 0 ? [`## ${title}`, ...items.map((x) => `- ${x}`), ''] : [];
  return [
    '# Session Handoff',
    '',
    objective ? `**Objective:** ${objective}` : '',
    workspace ? `**Workspace:** \`${workspace}\`` : '',
    '',
    ...sec('Completed', completed),
    ...sec('Next Steps', nextSteps),
    ...sec('Key Files', keyFiles.map((f) => `\`${f}\``)),
    ...sec('Constraints', constraints),
  ]
    .filter((line, idx, arr) => !(line === '' && arr[idx - 1] === ''))
    .join('\n');
}
