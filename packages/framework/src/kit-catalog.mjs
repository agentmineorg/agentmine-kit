/**
 * @agentmine/framework/kit-catalog — Layer-1 ($0) Live Package Catalog & Playground Engine
 *
 * Scans `agentmine-kit/packages/*` directly from disk so docs, API exports, LOC, test counts,
 * and verified runnable `examples/basic.mjs` snippets are ALWAYS 100% in sync with real code.
 * Also powers the 5 live interactive Playground labs on `https://kit.agentmine.org/`.
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

import { evaluateDraftQuality, scoreWithTasteProfile, detectSourceMisuse } from '../../content-gates/src/index.mjs';
import { analyzeTokenTelemetry, estimateTokens, buildCompactHandoffMarkdown, formatTokenCount } from '../../context-guard/src/index.mjs';
import { renderSparklineSvg, renderBarTimelineSvg, renderScatterSvg, renderKpiRingSvg } from '../../ui-charts/src/index.mjs';
import { createLayeredRouter, createModelRegistry, assertNonAutoregressiveL2Model } from '../../ai-router/src/index.mjs';
import { runDagWorkflow, topologicalSort } from '../../workflow-dag/src/index.mjs';
import { generateTotpSecret, buildOtpAuthUri, generateTotpCode, verifyTotpCode, resolveRpId } from '../../webauthn-totp/src/index.mjs';
import { encryptSecretValue, decryptSecretValue, maskSecret, narrowAllowedHosts, redactSecretsFromText, isHostAllowed } from '../../secrets-local/src/index.mjs';
import { evaluateDomainPolicy, isActionBlocked, validateRecipe } from '../../browser-sdk/src/index.mjs';
import { buildFrameworkAppFiles, slugifyAppName } from '../../app-starter/src/index.mjs';

const PACKAGE_META = Object.freeze({
  'framework': { priority: 1, category: 'Core & Server', runtime: 'Node + Browser', summary: 'Full-stack declarative app compiler: Auth, SQLite CRUD, 6-skin UI, Playground, and auto-MCP in ~45 lines.', demoApps: ['MCP & App Lab', 'Site Intel Lab'], playgroundLab: 'mcp' },
  'ui-shell': { priority: 2, category: 'Data & UI', runtime: 'Browser', summary: 'Dark/Light mode, 6 WCAG-AA skins, Left/Right thumb-arc switching, bottom sub-tabs, and monochrome SVGs.', demoApps: ['Charts Lab', 'Content Lab'], playgroundLab: 'charts' },
  'data-grid': { priority: 3, category: 'Data & UI', runtime: 'Node + Browser', summary: 'SQL-for-humans DataGrid: SELECT column picker, WHERE filters, M:N GROUP BY + aggregates, multi-sort, and Table/Card views.', demoApps: ['Site Intel Lab'], playgroundLab: 'intel' },
  'auth-sdk': { priority: 4, category: 'Auth & Security', runtime: 'Node & Edge', summary: 'Built-in scrypt Site Auth + Shared SSO, RBAC permissions, QA-bot isolation, and separation of duties.', demoApps: ['Security Lab'], playgroundLab: 'security' },
  'crud-store': { priority: 5, category: 'Data & UI', runtime: 'Node & Edge', summary: 'Portable single + batch CRUD engine with 1-tap Undo across Memory, JSON, node:sqlite, and Cloudflare DO SQLite.', demoApps: ['MCP & App Lab'], playgroundLab: 'mcp' },
  'ai-router': { priority: 6, category: '3-Layer AI & Autonomy', runtime: 'Node', summary: 'Strict L1 ($0) -> L2 classifier -> L3 LLM router with SHA-256 LRU cache, daily budget caps, and L3-to-L1 distillation.', demoApps: ['Router & DAG Lab'], playgroundLab: 'router' },
  'site-intelligence': { priority: 7, category: 'Browser & Site Intel', runtime: 'Node', summary: 'Declarative per-site extractors, SSRF/login-wall guards, and longitudinal time-series velocity tracking.', demoApps: ['Site Intel Lab', 'MCP & App Lab'], playgroundLab: 'intel' },
  'browser-sdk': { priority: 8, category: 'Browser & Site Intel', runtime: 'Node', summary: 'Default-deny payment/deletion safety policy, recipe validator, and remote Chrome relay RPC client.', demoApps: ['Security Lab'], playgroundLab: 'security' },
  'workflow-dag': { priority: 9, category: '3-Layer AI & Autonomy', runtime: 'Node', summary: 'Bounded parallel DAG runner with retries, timeouts, atomic checkpoints, AbortSignal, and FIFO mutex.', demoApps: ['Router & DAG Lab'], playgroundLab: 'router' },
  'mcp-kit': { priority: 10, category: 'Core & Server', runtime: 'Node & Edge', summary: 'Zero-dependency MCP JSON-RPC 2.0 server supporting tools, resources, prompts, batching, HTTP, and Stdio.', demoApps: ['MCP & App Lab'], playgroundLab: 'mcp' },
  'webauthn-totp': { priority: 11, category: 'Auth & Security', runtime: 'Node & Edge', summary: 'RFC 6238 replay-protected TOTP 2FA (SHA-1/256/512) and WebAuthn Passkey DER/P1363 crypto primitives.', demoApps: ['Security Lab'], playgroundLab: 'security' },
  'secrets-local': { priority: 12, category: 'Auth & Security', runtime: 'Node', summary: 'AES-256-GCM envelope vault with per-owner AAD, master-key rotation, host-pinning, and encoded log redaction.', demoApps: ['Security Lab'], playgroundLab: 'security' },
  'autonomy-core': { priority: 13, category: '3-Layer AI & Autonomy', runtime: 'Node', summary: 'Glass-Box audit ledger, self-observing friction detector, 1-tap shortcut promotion, and declarative UI guard.', demoApps: ['Autonomy Queue'], playgroundLab: 'autonomy' },
  'content-gates': { priority: 14, category: 'Content & Media', runtime: 'Node', summary: 'Deterministic $0 anti-slop detector, 6-axis emotion classifier, spoken pacing check, and verbatim copy guard.', demoApps: ['Content Lab'], playgroundLab: 'content' },
  'context-guard': { priority: 15, category: 'Content & Media', runtime: 'Node', summary: 'Token budget estimator, KV prompt-cache hit & TTL cold-drop analyzer, cost calculator, and compact handoff builder.', demoApps: ['Content Lab'], playgroundLab: 'content' },
  'ui-charts': { priority: 16, category: 'Data & UI', runtime: 'Node + Browser', summary: 'XSS-safe adaptive SVG sparklines, negative-aware timeline bars, Pareto frontier scatters, and KPI rings.', demoApps: ['Charts Lab', 'Site Intel Lab'], playgroundLab: 'charts' },
  'server-kit': { priority: 17, category: 'Core & Server', runtime: 'Node', summary: '0ms SSR theme pre-paint, SHA-256 cache-busting, RFC 9110 Range media streaming, SSE bus, SWR cache, and /llms.txt.', demoApps: ['MCP & App Lab'], playgroundLab: 'mcp' },
  'app-starter': { priority: 18, category: 'Core & Server', runtime: 'Node CLI', summary: 'CLI scaffolding Minute-1 QA-passing full-stack apps with pre-push gates and auto-MCP in ~35 lines.', demoApps: ['MCP & App Lab'], playgroundLab: 'mcp' },
  'qa-founder': { priority: 19, category: 'QA & Edge', runtime: 'Node + Chromium', summary: 'Playwright 390x844 mobile QA CLI enforcing 22+ Founder invariants, WCAG AA contrast, and weighted E2E flows.', demoApps: [], playgroundLab: '' },
  'worker-kit': { priority: 20, category: 'QA & Edge', runtime: 'Cloudflare Edge', summary: 'Web-standard edge router, SWR edge cache, KV rate limiter, OAuth redirect relay, and HKDF AES-GCM vault.', demoApps: [], playgroundLab: '' },
  'media-kit': { priority: 21, category: 'Content & Media', runtime: 'Node', summary: '9:16 kinetic ASS captions, dead-air audio trim planner, DP cheapest-clip solver, and FFprobe media QA gate.', demoApps: [], playgroundLab: '' },
  'vertical-player': { priority: 22, category: 'Content & Media', runtime: 'Browser', summary: 'Pre-warmed <16ms lockstep vertical video player chassis with 60Hz audio sync and modal video isolation.', demoApps: [], playgroundLab: '' },
  'colab-runner': { priority: 23, category: 'Content & Media', runtime: 'Node CLI', summary: '4-layer anti-leak Google Colab GPU batch runner with in-VM deadman switch, T4 default, and orphan sweeper.', demoApps: [], playgroundLab: '' },
});

function countDirLines(dir, matchExt) {
  if (!fs.existsSync(dir)) return { files: 0, lines: 0 };
  let files = 0;
  let lines = 0;
  for (const name of fs.readdirSync(dir)) {
    const fp = path.join(dir, name);
    const st = fs.statSync(fp);
    if (st.isDirectory()) {
      const sub = countDirLines(fp, matchExt);
      files += sub.files;
      lines += sub.lines;
    } else if (matchExt(name)) {
      files += 1;
      lines += fs.readFileSync(fp, 'utf8').split('\n').length;
    }
  }
  return { files, lines };
}

function countTestsInDir(dir) {
  if (!fs.existsSync(dir)) return 0;
  let count = 0;
  for (const name of fs.readdirSync(dir)) {
    if (!name.endsWith('.test.mjs')) continue;
    const raw = fs.readFileSync(path.join(dir, name), 'utf8');
    const matches = raw.match(/^\s*test\s*\(/gm);
    count += matches ? matches.length : 0;
  }
  return count;
}

const catalogCache = new Map();

export async function loadKitPackageCatalog(kitPackagesDir) {
  const dir = path.resolve(kitPackagesDir);
  if (catalogCache.has(dir)) return catalogCache.get(dir);
  if (!fs.existsSync(dir)) return [];

  const pkgs = fs
    .readdirSync(dir)
    .filter((d) => fs.statSync(path.join(dir, d)).isDirectory())
    .sort();

  const items = [];
  for (const slug of pkgs) {
    const pkgDir = path.join(dir, slug);
    const pjPath = path.join(pkgDir, 'package.json');
    if (!fs.existsSync(pjPath)) continue;
    const pj = JSON.parse(fs.readFileSync(pjPath, 'utf8'));
    const entry = pj.main || './src/index.mjs';
    const entryPath = path.resolve(pkgDir, entry);

    let exportsList = [];
    if (fs.existsSync(entryPath) && entryPath.endsWith('.mjs')) {
      try {
        const mod = await import(pathToFileURL(entryPath).href);
        exportsList = Object.keys(mod).sort();
      } catch {
        exportsList = [];
      }
    }

    const srcStats = countDirLines(path.join(pkgDir, 'src'), (n) => /\.(mjs|js|css|html)$/.test(n));
    const testCount = countTestsInDir(path.join(pkgDir, 'test'));
    const examplePath = path.join(pkgDir, 'examples', 'basic.mjs');
    const readmePath = path.join(pkgDir, 'README.md');
    const exampleCode = fs.existsSync(examplePath)
      ? fs.readFileSync(examplePath, 'utf8').replaceAll("'../src/index.mjs'", `'${pj.name}'`).trim()
      : '';
    const readmeMd = fs.existsSync(readmePath) ? fs.readFileSync(readmePath, 'utf8').trim() : '';
    const meta = PACKAGE_META[slug] || { priority: 99, category: 'Core & Server', runtime: 'Node', summary: pj.description || '', demoApps: [], playgroundLab: '' };
    const topExport = exportsList[0] || 'default';
    const importSnippet = `import { ${exportsList.slice(0, 2).join(', ') || topExport} } from '${pj.name || `@agentmine/${slug}`}';`;
    const demoApps = Array.isArray(meta.demoApps) ? [...meta.demoApps] : [];

    items.push({
      id: slug,
      priority: meta.priority || 99,
      name: pj.name || `@agentmine/${slug}`,
      version: pj.version || '1.0.0',
      description: meta.summary || pj.description || '',
      category: meta.category,
      runtime: meta.runtime || 'Node',
      demoApps,
      labLabel: demoApps.length > 0 ? demoApps.join(', ') : 'CLI / Code Example',
      playgroundLab: meta.playgroundLab || '',
      importSnippet,
      layer: 'L1',
      entry,
      sourceFiles: srcStats.files,
      sourceLoc: srcStats.lines,
      testCount,
      exportCount: exportsList.length,
      exports: exportsList,
      runCommand: `node packages/${slug}/examples/basic.mjs`,
      testCommand: `node --test packages/${slug}/test/*.test.mjs`,
      exampleCode,
      readmeMd,
    });
  }

  items.sort((a, b) => a.priority - b.priority);
  catalogCache.set(dir, items);
  return items;
}

/**
 * Executes one of the 5 live Layer-1 ($0 token) Playground labs.
 */
export async function runPlaygroundLab(lab, payload = {}, { mcpToolkit = null } = {}) {
  const t0 = performance.now();

  if (lab === 'content') {
    const kind = payload.kind === 'youtube_short' ? 'youtube_short' : 'x_post';
    const hook = String(payload.hook || '').slice(0, 400);
    const body = String(payload.body || '').slice(0, 4000);
    const sourceText = String(payload.sourceText || '').slice(0, 2000);

    const quality = evaluateDraftQuality({ kind, hook, body, sourceText });
    const taste = scoreWithTasteProfile(`${hook} ${body}`, {
      targetEmotions: { curiosity: 45, awe: 25, empathy: 15, satire: 10, urgency: 5, outrage: 0 },
      preferredTerms: ['layer-1', 'zero-dependency', 'deterministic', 'local'],
      avoidedTerms: ['synergy', 'revolutionary'],
    });
    const misuse = sourceText ? detectSourceMisuse({ draftText: body, sourceText }) : { misuse: false, verbatimMatch: null, impersonationRisk: false };

    const estTokens = estimateTokens(`${hook}\n${body}`);
    const now = Date.now();
    const contextHealth = analyzeTokenTelemetry([
      { inputTokens: 32_000, cacheReadTokens: 27_500, outputTokens: 900, timestampMs: now - 180_000 },
      { inputTokens: 54_000 + estTokens * 10, cacheReadTokens: 46_000, outputTokens: 1_200, timestampMs: now - 60_000 },
      { inputTokens: 76_000 + estTokens * 15, cacheReadTokens: 64_000, outputTokens: 1_400, timestampMs: now },
    ]);
    const handoffPreview = buildCompactHandoffMarkdown({
      objective: hook || 'Evaluate content draft with Layer-1 quality gates',
      completed: [`Quality score: ${quality.score}/100`, `Dominant emotion: ${quality.dominantEmotion}`],
      nextSteps: quality.flags.length > 0 ? quality.flags : ['Ready for publishing'],
      maxTokens: 240,
    });

    return {
      ok: true,
      lab,
      layer: 'L1',
      costUsd: 0,
      latencyMs: Number((performance.now() - t0).toFixed(2)),
      quality,
      taste,
      misuse,
      context: {
        draftTokens: estTokens,
        formattedContext: formatTokenCount(contextHealth.currentContextTokens),
        cacheHitPct: contextHealth.overallCacheHitPct,
        healthScore: contextHealth.healthScore,
        recommendation: contextHealth.recommendation,
        projectedTurnsToCritical: contextHealth.projectedTurnsToCritical,
        handoffPreview,
      },
    };
  }

  if (lab === 'charts') {
    const chartType = String(payload.chartType || 'sparkline');
    const rawStr = payload.values !== undefined ? String(payload.values).trim() : '14, 22, 19, 34, 48, 62, 85';
    const rawValues = rawStr
      .split(/[,\s]+/)
      .filter(Boolean)
      .map((s) => Number(s.trim()))
      .filter((n) => Number.isFinite(n))
      .slice(0, 32);
    if (rawValues.length < 2) {
      return { ok: false, error: 'Enter at least 2 comma-separated numbers (for example: 14, 22, 19, 34, 48).' };
    }
    const nums = rawValues;
    const showOption = payload.showOption !== false;
    const labels = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun', 'W2', 'W3', 'W4'];

    let svg = '';
    let snippet = '';
    if (chartType === 'bars') {
      const items = nums.map((v, i) => ({ label: labels[i] || `P${i + 1}`, value: v }));
      svg = renderBarTimelineSvg(items, { width: 340, height: 126, responsive: true });
      snippet = `import { renderBarTimelineSvg } from '@agentmine/ui-charts';\n\nconst svg = renderBarTimelineSvg(${JSON.stringify(items.slice(0, 6))}, { responsive: true });`;
    } else if (chartType === 'scatter') {
      const pts = nums.map((y, i) => ({
        x: Number((0.15 + i * 0.45).toFixed(2)),
        y,
        label: `Model ${i + 1}`,
        highlight: i === 0 || y === Math.max(...nums),
      }));
      svg = renderScatterSvg(pts, { width: 340, height: 150, showFrontier: showOption, xLabel: 'Cost / 1M', yLabel: 'Score', responsive: true });
      snippet = `import { renderScatterSvg } from '@agentmine/ui-charts';\n\nconst svg = renderScatterSvg(${JSON.stringify(pts.slice(0, 4))}, { showFrontier: ${showOption}, responsive: true });`;
    } else if (chartType === 'ring') {
      const pct = nums[nums.length - 1] <= 100 && nums[nums.length - 1] >= 0 ? nums[nums.length - 1] : 94;
      svg = renderKpiRingSvg(pct, { size: 96, strokeWidth: 8, label: 'L1 Share' });
      snippet = `import { renderKpiRingSvg } from '@agentmine/ui-charts';\n\nconst svg = renderKpiRingSvg(${Math.round(pct)}, { size: 96, label: 'L1 Share' });`;
    } else {
      svg = renderSparklineSvg(nums, { width: 340, height: 74, showArea: showOption, responsive: true });
      snippet = `import { renderSparklineSvg } from '@agentmine/ui-charts';\n\nconst svg = renderSparklineSvg([${nums.join(', ')}], { showArea: ${showOption}, responsive: true });`;
    }

    return {
      ok: true,
      lab,
      layer: 'L1',
      costUsd: 0,
      latencyMs: Number((performance.now() - t0).toFixed(2)),
      chartType,
      pointCount: nums.length,
      min: Math.min(...nums),
      max: Math.max(...nums),
      svg,
      snippet,
    };
  }

  if (lab === 'router') {
    const scenario = String(payload.scenario || 'distill');
    const concurrency = Math.max(1, Math.min(4, Math.floor(Number(payload.concurrency) || 2)));
    const router = createLayeredRouter({ dailyL3BudgetUsd: 0.5, dailyL3CallCap: 10 });
    const registry = createModelRegistry();
    const rankedModels = registry.rankByValue({ layer: 'L3' });

    const trace = [];
    if (scenario === 'l2_guard') {
      let blockedMsg = '';
      try {
        assertNonAutoregressiveL2Model('gemini-3.5-flash-lite');
      } catch (err) {
        blockedMsg = err.message;
      }
      const allowedClassifier = assertNonAutoregressiveL2Model('jev-decisions-v1');
      trace.push({ step: 'Guard: gemini-3.5-flash-lite as L2', layer: 'BLOCKED', costUsd: 0, detail: blockedMsg });
      trace.push({ step: 'Guard: jev-decisions-v1 as L2', layer: 'L2', costUsd: 0.00002, detail: `Allowed (${allowedClassifier})` });
    } else if (scenario === 'l2_hit') {
      const r1 = await router.execute({
        taskName: 'classify_lead',
        input: { text: 'Enterprise plan inquiry from team lead' },
        l1Fn: () => ({ handled: false }),
        l2ModelId: 'jev-decisions-v1',
        l2Fn: async () => ({ confidence: 0.93, costUsd: 0.00002, result: { queue: 'sales' } }),
      });
      trace.push({ step: 'Call #1 (L2 Non-Autoregressive Classifier)', layer: r1.layer, costUsd: r1.costUsd, detail: `Confidence 0.93 · Handled in ${r1.latencyMs ?? 0.1}ms` });

      const r2 = await router.execute({
        taskName: 'classify_lead',
        input: { text: 'Urgent billing outage' },
        l1Fn: (inp) => (/outage/i.test(inp?.text || '') ? { handled: true, result: { queue: 'ops' } } : { handled: false }),
        l2ModelId: 'jev-decisions-v1',
        l2Fn: async () => ({ confidence: 0.91, costUsd: 0.00002, result: { queue: 'ops' } }),
      });
      trace.push({ step: 'Call #2 (L1 Rule Short-Circuit)', layer: r2.layer, costUsd: r2.costUsd, detail: `Handled in ${r2.latencyMs ?? 0.05}ms ($0)` });
    } else {
      const r1 = await router.execute({
        taskName: 'classify_lead',
        input: { text: 'Enterprise outage needs urgent fix' },
        l1Fn: () => ({ handled: false }),
        l3Providers: [
          {
            providerId: 'gemini',
            estimatedCostUsd: 0.009,
            fn: async () => ({
              result: { queue: 'ops-urgent' },
              distilledL1Fn: (inp) =>
                /outage|urgent/i.test(inp?.text || '') ? { handled: true, result: { queue: 'ops-urgent' } } : { handled: false },
            }),
          },
        ],
      });
      trace.push({ step: 'Call #1 (Cold -> L3 + Distill Rule)', layer: r1.layer, costUsd: r1.costUsd, detail: `Handled in ${r1.latencyMs ?? 0.5}ms ($${r1.costUsd})` });

      const r2 = await router.execute({
        taskName: 'classify_lead',
        input: { text: 'Urgent billing outage on edge' },
        l1Fn: () => ({ handled: false }),
      });
      trace.push({ step: 'Call #2 (Distilled Repeat)', layer: r2.layer, costUsd: r2.costUsd, detail: `Handled in ${r2.latencyMs ?? 0.05}ms ($0)` });
    }

    // Run a live parallel DAG pipeline with @agentmine/workflow-dag
    const dagSteps = [
      { id: 'ingest', run: async () => ({ rows: 24 }) },
      { id: 'quality_gate', dependsOn: ['ingest'], run: async ({ outputs }) => ({ passed: outputs.ingest.rows - 2 }) },
      { id: 'score_velocity', dependsOn: ['ingest'], run: async ({ outputs }) => ({ topScore: 92, count: outputs.ingest.rows }) },
      {
        id: 'publish_summary',
        dependsOn: ['quality_gate', 'score_velocity'],
        run: async ({ outputs }) => ({ ready: outputs.quality_gate.passed, topScore: outputs.score_velocity.topScore }),
      },
    ];
    const dagOrder = topologicalSort(dagSteps);
    const dagRes = await runDagWorkflow({ runId: `play_${Date.now().toString(36)}`, steps: dagSteps, concurrency });

    return {
      ok: true,
      lab,
      layer: 'L1',
      costUsd: 0,
      latencyMs: Number((performance.now() - t0).toFixed(2)),
      trace,
      routerMetrics: router.getMetrics(),
      topModels: rankedModels.slice(0, 3),
      dag: {
        order: dagOrder,
        durationMs: dagRes.durationMs,
        peakConcurrency: dagRes.peakConcurrency,
        stepStates: dagRes.stepStates,
      },
    };
  }

  if (lab === 'security') {
    const secret = String(payload.totpSecret || '').trim() || generateTotpSecret();
    const generated = await generateTotpCode(secret);
    const codeToVerify = String(payload.verifyCode || '').trim() || generated.code;
    const firstCheck = await verifyTotpCode(secret, codeToVerify);
    const replayCheck = firstCheck.valid
      ? await verifyTotpCode(secret, codeToVerify, { lastUsedStep: firstCheck.step })
      : { valid: false, reason: 'Initial verification failed.' };

    // Live AES-256-GCM envelope + redaction + host pinning demo
    const demoKey = crypto.randomBytes(32);
    const sampleSecret = String(payload.sampleSecret || 'sk-demo-9876543210abcdef').slice(0, 120);
    const envelope = encryptSecretValue(sampleSecret, demoKey, 'owner:playground:openai');
    const roundTripOk = decryptSecretValue(envelope, demoKey, 'owner:playground:openai') === sampleSecret;
    let crossOwnerBlocked = false;
    try {
      decryptSecretValue(envelope, demoKey, 'owner:attacker:openai');
    } catch {
      crossOwnerBlocked = true;
    }

    const targetUrl = String(payload.targetUrl || 'https://checkout.stripe.com/pay/cs_123').trim();
    const targetAction = String(payload.targetAction || 'Pay Now').trim();
    const domainCheck = evaluateDomainPolicy(targetUrl, { 'x.com': { enabled: true, level: 'autonomous' } });
    const actionCheck = isActionBlocked({ action: 'click', targetLabel: targetAction });
    const recipeCheck = validateRecipe({
      id: 'playground_check',
      startUrl: targetUrl,
      steps: [{ action: 'click', targetLabel: targetAction }],
    });

    const hostPinNarrow = narrowAllowedHosts(['sub.openai.com'], ['*.openai.com']);

    return {
      ok: true,
      lab,
      layer: 'L1',
      costUsd: 0,
      latencyMs: Number((performance.now() - t0).toFixed(2)),
      totp: {
        secret,
        code: generated.code,
        remainingSec: generated.remainingSec,
        rpId: resolveRpId('kit.agentmine.org'),
        otpAuthUri: buildOtpAuthUri({ secret, accountName: 'demo@agentmine.org', issuer: 'AgentMine' }),
        firstVerifyValid: firstCheck.valid,
        replayRejected: !replayCheck.valid,
      },
      vault: {
        masked: maskSecret(sampleSecret),
        roundTripOk,
        crossOwnerAadBlocked: crossOwnerBlocked,
        wildcardEscalationBlocked: hostPinNarrow.length === 0,
        hostAllowedOpenAi: isHostAllowed('api.openai.com', ['api.openai.com']),
        redactedLog: redactSecretsFromText(`Header Bearer ${sampleSecret} & query=${encodeURIComponent(sampleSecret)}`, [sampleSecret]),
      },
      browserPolicy: {
        targetUrl,
        domainAllowed: domainCheck.allowed,
        domainReason: domainCheck.reason || 'Allowed (autonomous)',
        actionBlocked: actionCheck.blocked,
        actionReason: actionCheck.reason || 'Action allowed',
        recipeValid: recipeCheck.valid,
      },
    };
  }

  if (lab === 'mcp') {
    const template = String(payload.template || 'crm');
    const appTitle = String(payload.appTitle || (template === 'crm' ? 'Lead Pipeline' : template === 'queue' ? 'Content Queue' : 'Signal Tracker')).slice(0, 60);
    const slug = slugifyAppName(appTitle);
    const files = buildFrameworkAppFiles({ slug, title: appTitle, port: 4325 });

    const READONLY_PLAYGROUND_TOOLS = new Set([
      'capabilities_list',
      'list_kit_packages',
      'telemetry_status',
      'site_intel_extract',
      'list_autonomy_proposals',
    ]);
    const allTools = mcpToolkit ? mcpToolkit.listTools() : [];
    const tools = allTools.filter((t) => READONLY_PLAYGROUND_TOOLS.has(t.name) || t.name.endsWith('_list'));
    const requestedTool = String(payload.toolName || tools[0]?.name || '');
    const selectedTool = tools.some((t) => t.name === requestedTool) ? requestedTool : (tools[0]?.name || '');
    let mcpCallResult = null;
    if (mcpToolkit && requestedTool && !tools.some((t) => t.name === requestedTool)) {
      return { ok: false, error: `Tool "${requestedTool}" requires authenticated admin access on POST /mcp.` };
    }
    if (mcpToolkit && selectedTool) {
      const readOnlyCheck = (cap) => ({
        allowed: cap === 'read',
        reason: cap === 'read' ? null : 'Playground MCP inspector is read-only.',
      });
      const defaultArgs = selectedTool === 'site_intel_extract'
        ? { url: 'https://x.com/home', text: '@agentmine shipped 23 Layer-1 packages — 14.2K views 540 likes 32 replies' }
        : {};
      const rpc = await mcpToolkit.handleJsonRpc(
        {
          jsonrpc: '2.0',
          id: 1,
          method: 'tools/call',
          params: { name: selectedTool, arguments: { ...defaultArgs, ...(payload.toolArgs || {}) } },
        },
        { ownerId: 'owner:founder', checkPermission: readOnlyCheck }
      );
      mcpCallResult = {
        toolName: selectedTool,
        ok: !rpc?.error && !rpc?.result?.isError,
        summary: rpc?.error
          ? rpc.error.message
          : typeof rpc?.result?.structuredContent === 'object'
            ? summarizeStructured(rpc.result.structuredContent)
            : 'Completed',
      };
    }

    return {
      ok: true,
      lab,
      layer: 'L1',
      costUsd: 0,
      latencyMs: Number((performance.now() - t0).toFixed(2)),
      tools: tools.map((t) => ({ name: t.name, description: t.description })),
      mcpCallResult,
      recipe: {
        slug,
        title: appTitle,
        cliCommand: `node packages/app-starter/bin/agentmine-new.mjs ${slug} --framework --title "${appTitle}" --port 4325`,
        fileCount: Object.keys(files).length,
        serverLines: files['src/server.mjs'].split('\n').length,
        serverCode: files['src/server.mjs'],
      },
    };
  }

  return { ok: false, error: `Unknown playground lab "${lab}".` };
}

function summarizeStructured(obj) {
  if (!obj || typeof obj !== 'object') return String(obj ?? '');
  const parts = [];
  if (obj.totalRows !== undefined) parts.push(`${obj.totalRows} total records`);
  if (Array.isArray(obj.items)) parts.push(`${obj.items.length} ${obj.items.length === 1 ? 'item' : 'items'} returned`);
  if (Array.isArray(obj.adapters)) parts.push(`${obj.adapters.length} site adapters`);
  if (Array.isArray(obj.series)) parts.push(`${obj.series.length} tracked series`);
  if (obj.autonomyMode) parts.push(`Mode: ${obj.autonomyMode}`);
  if (obj.router?.zeroCostRatioPct !== undefined) parts.push(`L1 $0 share: ${obj.router.zeroCostRatioPct}%`);
  return parts.length > 0 ? parts.join(' · ') : 'Tool executed cleanly at $0 tokens';
}
