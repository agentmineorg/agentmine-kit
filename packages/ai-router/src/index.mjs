/**
 * @agentmine/ai-router — Strict 3-Layer Execution Router, Circuit Breaker,
 * L3 -> L1 Distillation Store, and Live Model Value-Score Registry.
 *
 * Architectural boundary enforced at runtime:
 *  - Layer 1 ($0): Pure deterministic rules, regex, SQL, distilled recipes.
 *  - Layer 2 (Non-Autoregressive ML): Single-pass classifiers, scorers, embeddings, Decisions API.
 *    Explicitly rejects autoregressive LLMs (e.g. Gemini Flash, GPT, Claude) mislabeled as Layer 2.
 *  - Layer 3 (Autoregressive LLMs): Creativity, visual critique, novel diagnosis — cached by SHA-256,
 *    governed by daily USD & call caps, protected by circuit breakers, and distilled down to Layer 1.
 */

import crypto from 'node:crypto';

const AUTOREGRESSIVE_LLM_RE = /\b(gemini-\d|gemini-flash|gemini-pro|gpt-4|gpt-5|gpt-oss|claude-|deepseek-|llama-3|qwen|o1-|o3-)\b/i;

export function assertNonAutoregressiveL2Model(modelId = '') {
  const s = String(modelId || '').trim();
  if (s && AUTOREGRESSIVE_LLM_RE.test(s) && !/decisions|classifier|embed|rerank/i.test(s)) {
    const err = new Error(
      `Layer-2 boundary violation: "${s}" is an autoregressive LLM (Layer 3), not a non-autoregressive Layer-2 classifier/scorer.`
    );
    err.code = 'L2_BOUNDARY_VIOLATION';
    throw err;
  }
  return true;
}

export function createCircuitBreaker({ failureThreshold = 3, cooldownMs = 60_000 } = {}) {
  const state = new Map(); // providerId -> { failures, openUntil, lastError, successes }

  function get(providerId) {
    if (!state.has(providerId)) {
      state.set(providerId, { failures: 0, openUntil: 0, lastError: null, successes: 0 });
    }
    return state.get(providerId);
  }

  return {
    isAvailable(providerId, nowMs = Date.now()) {
      const s = get(providerId);
      return nowMs >= s.openUntil;
    },
    recordSuccess(providerId) {
      const s = get(providerId);
      s.failures = 0;
      s.openUntil = 0;
      s.lastError = null;
      s.successes += 1;
    },
    recordFailure(providerId, errorMessage = 'Provider error', nowMs = Date.now()) {
      const s = get(providerId);
      s.failures += 1;
      s.lastError = String(errorMessage);
      if (s.failures >= failureThreshold) {
        s.openUntil = nowMs + cooldownMs;
      }
    },
    snapshot(nowMs = Date.now()) {
      const out = {};
      for (const [id, s] of state.entries()) {
        out[id] = {
          healthy: nowMs >= s.openUntil,
          failures: s.failures,
          successes: s.successes,
          cooldownRemainingMs: Math.max(0, s.openUntil - nowMs),
          lastError: s.lastError,
        };
      }
      return out;
    },
  };
}

export const SEED_MODEL_CATALOG = Object.freeze([
  { id: 'gemini-3.5-flash-lite', provider: 'gemini', layer: 'L3', tier: 'fast', costPer1MInputUsd: 0.10, costPer1MOutputUsd: 0.40, elo: 1365 },
  { id: 'gemini-3.5-pro', provider: 'gemini', layer: 'L3', tier: 'frontier', costPer1MInputUsd: 1.25, costPer1MOutputUsd: 5.00, elo: 1455 },
  { id: 'deepseek-flash', provider: 'deepseek', layer: 'L3', tier: 'fast', costPer1MInputUsd: 0.14, costPer1MOutputUsd: 0.28, elo: 1350 },
  { id: 'qwen/qwen3.8-27b', provider: 'groq', layer: 'L3', tier: 'fast', costPer1MInputUsd: 0.18, costPer1MOutputUsd: 0.36, elo: 1370 },
  { id: 'jev-decisions-v1', provider: 'openrouter', layer: 'L2', tier: 'classifier', costPer1MInputUsd: 0.02, costPer1MOutputUsd: 0.02, elo: null },
]);

export function createModelRegistry({ models = SEED_MODEL_CATALOG, aliases = {} } = {}) {
  const list = [...models];
  const aliasMap = new Map(Object.entries(aliases));

  return {
    resolve(id) {
      const target = aliasMap.get(id) || id;
      return list.find((m) => m.id === target) || null;
    },
    list({ layer = null, provider = null } = {}) {
      return list.filter((m) => (!layer || m.layer === layer) && (!provider || m.provider === provider));
    },
    rankByValue({ layer = 'L3' } = {}) {
      return this.list({ layer })
        .map((m) => {
          const blendedCost = (Number(m.costPer1MInputUsd || 0) + Number(m.costPer1MOutputUsd || 0)) / 2;
          const valueScore = m.elo && blendedCost > 0 ? Number((m.elo / (blendedCost * 100)).toFixed(2)) : 0;
          return { ...m, blendedCostPer1M: Number(blendedCost.toFixed(4)), valueScore };
        })
        .sort((a, b) => b.valueScore - a.valueScore);
    },
    upsert(entry) {
      const idx = list.findIndex((m) => m.id === entry.id);
      if (idx >= 0) list[idx] = { ...list[idx], ...entry };
      else list.push({ ...entry });
      return entry;
    },
  };
}

/**
 * Strict 3-Layer Router with:
 *  - Distilled L1 rule registry (L3 -> L1 promotion drops repeat work to $0)
 *  - L2 non-autoregressive boundary enforcement
 *  - Semantic SHA-256 cache for L3
 *  - Daily L3 budget & call governance
 *  - Automatic provider failover via Circuit Breaker
 */
export function createLayeredRouter({
  confidenceThreshold = 0.82,
  dailyL3BudgetUsd = 1.0,
  dailyL3CallCap = 30,
  avgBaselineL3CostUsd = 0.012,
  avgBaselineL3Tokens = 1800,
} = {}) {
  const distilledRecipes = new Map(); // taskKey -> { pattern, result, promotedAt, hits }
  const l3Cache = new Map(); // sha256 -> { result, createdAt }
  const breaker = createCircuitBreaker();
  const telemetry = {
    l1Calls: 0,
    distilledHits: 0,
    l2Calls: 0,
    l3Calls: 0,
    l3CacheHits: 0,
    l3CostUsd: 0,
    l3TokensUsed: 0,
  };

  function hashKey(taskName, input) {
    return crypto.createHash('sha256').update(`${taskName}:${JSON.stringify(input ?? '')}`).digest('hex');
  }

  return {
    breaker,
    distillToLayer1(taskKey, resolverFn, meta = {}) {
      distilledRecipes.set(String(taskKey), {
        taskKey: String(taskKey),
        resolverFn,
        promotedAt: new Date().toISOString(),
        hits: 0,
        meta,
      });
    },
    listDistilled() {
      return [...distilledRecipes.values()].map(({ taskKey, promotedAt, hits, meta }) => ({
        taskKey,
        promotedAt,
        hits,
        meta,
      }));
    },
    async execute({
      taskName = 'task',
      input = null,
      l1Fn = null,
      l2ModelId = '',
      l2Fn = null,
      l3Providers = [], // Array<{ providerId, fn, estimatedCostUsd, estimatedTokens }>
      allowDistill = true,
    } = {}) {
      const t0 = performance.now();

      // 0. Check distilled L1 recipe first ($0)
      const distilled = distilledRecipes.get(taskName);
      if (distilled && typeof distilled.resolverFn === 'function') {
        const res = await distilled.resolverFn(input);
        if (res && res.handled) {
          distilled.hits += 1;
          telemetry.l1Calls += 1;
          telemetry.distilledHits += 1;
          return {
            layer: 'L1_DISTILLED',
            taskName,
            costUsd: 0,
            tokensUsed: 0,
            latencyMs: Number((performance.now() - t0).toFixed(2)),
            result: res.result,
          };
        }
      }

      // 1. Layer 1 ($0 deterministic)
      if (typeof l1Fn === 'function') {
        const l1 = await l1Fn(input);
        if (l1 && l1.handled) {
          telemetry.l1Calls += 1;
          return {
            layer: 'L1',
            taskName,
            costUsd: 0,
            tokensUsed: 0,
            latencyMs: Number((performance.now() - t0).toFixed(2)),
            result: l1.result,
          };
        }
      }

      // 2. Layer 2 (Strictly non-autoregressive ML)
      if (typeof l2Fn === 'function') {
        assertNonAutoregressiveL2Model(l2ModelId);
        const l2 = await l2Fn(input);
        telemetry.l2Calls += 1;
        if (l2 && Number(l2.confidence || 0) >= confidenceThreshold) {
          return {
            layer: 'L2',
            taskName,
            costUsd: Number(l2.costUsd || 0),
            tokensUsed: 0,
            confidence: l2.confidence,
            latencyMs: Number((performance.now() - t0).toFixed(2)),
            result: l2.result,
          };
        }
      }

      // 3. Layer 3 (Autoregressive LLM with SHA-256 semantic cache + circuit breaker + budget cap)
      if (Array.isArray(l3Providers) && l3Providers.length > 0) {
        const cKey = hashKey(taskName, input);
        if (l3Cache.has(cKey)) {
          telemetry.l3CacheHits += 1;
          return {
            layer: 'L3_CACHE',
            taskName,
            costUsd: 0,
            tokensUsed: 0,
            cacheHit: true,
            latencyMs: Number((performance.now() - t0).toFixed(2)),
            result: l3Cache.get(cKey).result,
          };
        }

        const estCost = Number(l3Providers[0]?.estimatedCostUsd ?? avgBaselineL3CostUsd);
        if (telemetry.l3Calls >= dailyL3CallCap || telemetry.l3CostUsd + estCost > dailyL3BudgetUsd) {
          const err = new Error(`L3 daily governance cap reached (${telemetry.l3Calls}/${dailyL3CallCap}, $${telemetry.l3CostUsd.toFixed(4)}/${dailyL3BudgetUsd}).`);
          err.code = 'L3_BUDGET_CAP';
          throw err;
        }

        let lastErr = null;
        for (const prov of l3Providers) {
          const pid = prov.providerId || 'default';
          if (!breaker.isAvailable(pid)) continue;
          try {
            const out = await prov.fn(input);
            breaker.recordSuccess(pid);
            const cost = Number(out?.costUsd ?? prov.estimatedCostUsd ?? estCost);
            const tokens = Number(out?.tokensUsed ?? prov.estimatedTokens ?? avgBaselineL3Tokens);
            telemetry.l3Calls += 1;
            telemetry.l3CostUsd = Number((telemetry.l3CostUsd + cost).toFixed(6));
            telemetry.l3TokensUsed += tokens;
            const payload = out?.result !== undefined ? out.result : out;
            l3Cache.set(cKey, { result: payload, createdAt: Date.now() });

            if (allowDistill && typeof out?.distilledL1Fn === 'function') {
              this.distillToLayer1(taskName, out.distilledL1Fn, { sourceProvider: pid });
            }

            return {
              layer: 'L3',
              providerId: pid,
              taskName,
              costUsd: cost,
              tokensUsed: tokens,
              latencyMs: Number((performance.now() - t0).toFixed(2)),
              result: payload,
            };
          } catch (err) {
            breaker.recordFailure(pid, err?.message || 'failed');
            lastErr = err;
          }
        }
        throw lastErr || new Error('All L3 providers are unavailable (circuit open).');
      }

      return { layer: 'NONE', taskName, costUsd: 0, tokensUsed: 0, result: null };
    },

    getMetrics() {
      const totalHandled = telemetry.l1Calls + telemetry.l2Calls + telemetry.l3Calls + telemetry.l3CacheHits;
      const zeroCostCalls = telemetry.l1Calls + telemetry.l3CacheHits;
      const zeroCostRatioPct = totalHandled > 0 ? Number(((zeroCostCalls / totalHandled) * 100).toFixed(1)) : 100;
      const estimatedUsdSaved = Number((zeroCostCalls * avgBaselineL3CostUsd).toFixed(4));
      const estimatedTokensSaved = zeroCostCalls * avgBaselineL3Tokens;
      return {
        ...telemetry,
        totalHandled,
        zeroCostRatioPct,
        estimatedUsdSaved,
        estimatedTokensSaved,
        distilledCount: distilledRecipes.size,
        providers: breaker.snapshot(),
      };
    },
  };
}
