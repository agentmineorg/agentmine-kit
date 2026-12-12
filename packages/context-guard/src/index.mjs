/**
 * @agentmine/context-guard — Zero-Dependency Layer-1 ($0) Token Budget,
 * Context Occupancy, KV Prompt-Cache Telemetry, Cost Estimator & Clean Handoff Synthesizer.
 *
 * Extracted from agy-context-autopilot (src/transcript-analyzer.mjs & src/handoff.mjs).
 */

export const DEFAULT_THRESHOLDS = Object.freeze({
  warnTokens: 120_000,
  highTokens: 200_000,
  criticalTokens: 320_000,
  cacheTtlMinutes: 5,
});

export const DEFAULT_PRICING_PER_1M = Object.freeze({
  inputUsd: 1.25,
  cacheReadUsd: 0.3125,
  outputUsd: 5.0,
});

export function formatTokenCount(n) {
  const num = Math.max(0, Math.round(Number(n) || 0));
  if (num >= 1_000_000) return `${(num / 1_000_000).toFixed(2)}M`;
  if (num >= 1_000) return `${(num / 1_000).toFixed(1)}K`;
  return String(num);
}

/**
 * Fast deterministic Layer-1 ($0) token count estimator (~3.7 chars/token for code/mixed prose).
 */
export function estimateTokens(text = '') {
  const s = String(text ?? '');
  if (!s) return 0;
  const words = s.trim().split(/\s+/).filter(Boolean).length;
  const charEst = Math.ceil(s.length / 3.8);
  const wordEst = Math.ceil(words * 1.32);
  return Math.max(1, Math.round((charEst + wordEst) / 2));
}

/**
 * Estimates total session USD spend and cache savings from turn telemetry.
 */
export function estimateSessionCostUsd(turns = [], pricing = DEFAULT_PRICING_PER_1M) {
  const p = { ...DEFAULT_PRICING_PER_1M, ...(pricing || {}) };
  const list = Array.isArray(turns) ? turns : [];
  let uncachedInput = 0;
  let cachedInput = 0;
  let output = 0;

  for (const t of list) {
    const inp = Math.max(0, Number(t?.inputTokens || 0));
    const cacheRead = Math.max(0, Math.min(inp, Number(t?.cacheReadTokens || 0)));
    const out = Math.max(0, Number(t?.outputTokens || 0));
    uncachedInput += inp - cacheRead;
    cachedInput += cacheRead;
    output += out;
  }

  const actualUsd =
    (uncachedInput / 1_000_000) * p.inputUsd +
    (cachedInput / 1_000_000) * p.cacheReadUsd +
    (output / 1_000_000) * p.outputUsd;
  const uncachedBaselineUsd =
    ((uncachedInput + cachedInput) / 1_000_000) * p.inputUsd + (output / 1_000_000) * p.outputUsd;
  const cacheSavingsUsd = Math.max(0, uncachedBaselineUsd - actualUsd);

  return {
    actualUsd: Number(actualUsd.toFixed(6)),
    uncachedBaselineUsd: Number(uncachedBaselineUsd.toFixed(6)),
    cacheSavingsUsd: Number(cacheSavingsUsd.toFixed(6)),
  };
}

/**
 * Analyzes an array of turn telemetry records:
 *   `{ inputTokens, cacheReadTokens, outputTokens, timestampMs }`
 * Computes current/peak occupancy, KV cache hit rate, TTL-attributed cold-cache drop waste,
 * burn-rate forecast (`avgGrowthPerTurn`, `projectedTurnsToCritical`), 0-100 health score,
 * severity, and action recommendation (`continue` | `compact` | `handoff`).
 */
export function analyzeTokenTelemetry(turns = [], thresholds = DEFAULT_THRESHOLDS) {
  const cfg = { ...DEFAULT_THRESHOLDS, ...(thresholds || {}) };
  const list = Array.isArray(turns) ? turns : [];
  const ttlMs = Math.max(1, Number(cfg.cacheTtlMinutes || 5)) * 60_000;

  let totalInput = 0;
  let totalCacheRead = 0;
  let totalOutput = 0;
  let peakContextTokens = 0;
  let coldCacheDrops = 0;
  let ttlExpiredDrops = 0;
  let uncachedRefillWaste = 0;
  let growthSum = 0;
  let growthSamples = 0;

  let prevCacheRate = null;
  let prevInput = null;
  let prevTs = null;

  for (let i = 0; i < list.length; i += 1) {
    const t = list[i] || {};
    const inp = Math.max(0, Number(t.inputTokens || 0));
    const cacheRead = Math.max(0, Math.min(inp, Number(t.cacheReadTokens || 0)));
    const out = Math.max(0, Number(t.outputTokens || 0));
    const ts = Number.isFinite(Number(t.timestampMs)) ? Number(t.timestampMs) : null;

    totalInput += inp;
    totalCacheRead += cacheRead;
    totalOutput += out;
    if (inp > peakContextTokens) peakContextTokens = inp;

    if (prevInput !== null && inp > prevInput) {
      growthSum += inp - prevInput;
      growthSamples += 1;
    }

    const rate = inp > 0 ? cacheRead / inp : 0;
    const idleGapExceeded = ts !== null && prevTs !== null && ts - prevTs > ttlMs;
    if (i > 0 && prevCacheRate !== null && prevCacheRate >= 0.6 && rate < 0.25 && inp >= 20_000) {
      coldCacheDrops += 1;
      if (idleGapExceeded) ttlExpiredDrops += 1;
      uncachedRefillWaste += inp - cacheRead;
    }

    prevCacheRate = rate;
    prevInput = inp;
    if (ts !== null) prevTs = ts;
  }

  const last = list[list.length - 1] || {};
  const currentContextTokens = Math.max(0, Number(last.inputTokens || 0));
  const overallCacheHitPct = totalInput > 0 ? Number(((totalCacheRead / totalInput) * 100).toFixed(1)) : 100;
  const lastTurnCacheHitPct =
    currentContextTokens > 0
      ? Number(((Math.min(currentContextTokens, Number(last.cacheReadTokens || 0)) / currentContextTokens) * 100).toFixed(1))
      : 100;
  const occupancyPct = cfg.criticalTokens > 0
    ? Number(Math.min(100, (currentContextTokens / cfg.criticalTokens) * 100).toFixed(1))
    : 0;
  const avgGrowthPerTurn = growthSamples > 0 ? Math.round(growthSum / growthSamples) : 0;
  const remainingTokens = Math.max(0, cfg.criticalTokens - currentContextTokens);
  const projectedTurnsToCritical =
    avgGrowthPerTurn > 0 ? Math.max(0, Math.floor(remainingTokens / avgGrowthPerTurn)) : null;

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

  const occupancyPenalty = Math.min(55, Math.round((currentContextTokens / Math.max(1, cfg.criticalTokens)) * 55));
  const cachePenalty = overallCacheHitPct < 70 ? Math.round((70 - overallCacheHitPct) * 0.5) : 0;
  const dropPenalty = Math.min(20, coldCacheDrops * 8);
  const healthScore = Math.max(0, Math.min(100, 100 - occupancyPenalty - cachePenalty - dropPenalty));
  const cost = estimateSessionCostUsd(list);

  return {
    turns: list.length,
    currentContextTokens,
    peakContextTokens,
    occupancyPct,
    remainingTokens,
    avgGrowthPerTurn,
    projectedTurnsToCritical,
    totalInput,
    totalCacheRead,
    totalOutput,
    overallCacheHitPct,
    lastTurnCacheHitPct,
    coldCacheDrops,
    ttlExpiredDrops,
    uncachedRefillWaste,
    healthScore,
    severity,
    recommendation,
    estimatedCostUsd: cost.actualUsd,
    cacheSavingsUsd: cost.cacheSavingsUsd,
  };
}

/**
 * Builds a compact, deduplicated, token-budgeted markdown handoff brief to restart a clean context.
 */
export function buildCompactHandoffMarkdown({
  objective = '',
  workspace = '',
  completed = [],
  nextSteps = [],
  keyFiles = [],
  constraints = [],
  maxTokens = 1200,
} = {}) {
  const dedupe = (items) =>
    [...new Set((Array.isArray(items) ? items : []).map((x) => String(x || '').trim()).filter(Boolean))];
  const sec = (title, items) => (items.length > 0 ? [`## ${title}`, ...items.map((x) => `- ${x}`), ''] : []);

  const raw = [
    '# Session Handoff',
    '',
    objective ? `**Objective:** ${String(objective).trim()}` : '',
    workspace ? `**Workspace:** \`${String(workspace).trim()}\`` : '',
    '',
    ...sec('Completed', dedupe(completed)),
    ...sec('Next Steps', dedupe(nextSteps)),
    ...sec('Key Files', dedupe(keyFiles).map((f) => `\`${f}\``)),
    ...sec('Constraints', dedupe(constraints)),
  ]
    .filter((line, idx, arr) => !(line === '' && arr[idx - 1] === ''))
    .join('\n')
    .trim();

  if (maxTokens > 0 && estimateTokens(raw) > maxTokens) {
    const maxChars = Math.max(120, Math.floor(maxTokens * 3.5));
    return `${raw.slice(0, maxChars).trimEnd()}\n\n_[Truncated to stay within ${maxTokens}-token handoff budget]_`;
  }
  return raw;
}
