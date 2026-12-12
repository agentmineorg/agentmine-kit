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
  'framework': { category: 'Core Framework', playgroundLab: 'mcp' },
  'app-starter': { category: 'Core Framework', playgroundLab: 'mcp' },
  'auth-sdk': { category: 'Auth & Security', playgroundLab: 'security' },
  'webauthn-totp': { category: 'Auth & Security', playgroundLab: 'security' },
  'secrets-local': { category: 'Auth & Security', playgroundLab: 'security' },
  'crud-store': { category: 'Data & CRUD', playgroundLab: 'mcp' },
  'data-grid': { category: 'Data & CRUD', playgroundLab: 'charts' },
  'server-kit': { category: 'Server & Realtime', playgroundLab: 'mcp' },
  'worker-kit': { category: 'Edge & Workers', playgroundLab: 'security' },
  'mcp-kit': { category: 'Agents & MCP', playgroundLab: 'mcp' },
  'workflow-dag': { category: 'Orchestration', playgroundLab: 'router' },
  'ui-shell': { category: 'UI & Mobile', playgroundLab: 'charts' },
  'ui-charts': { category: 'UI & Mobile', playgroundLab: 'charts' },
  'ai-router': { category: '3-Layer AI', playgroundLab: 'router' },
  'autonomy-core': { category: '3-Layer AI', playgroundLab: 'router' },
  'content-gates': { category: 'Content & Quality', playgroundLab: 'content' },
  'context-guard': { category: 'Content & Quality', playgroundLab: 'content' },
  'site-intelligence': { category: 'Browser & Intel', playgroundLab: 'intel' },
  'browser-sdk': { category: 'Browser & Intel', playgroundLab: 'security' },
  'qa-founder': { category: 'QA & Governance', playgroundLab: 'content' },
  'media-kit': { category: 'Media & GPU', playgroundLab: 'content' },
  'colab-runner': { category: 'Media & GPU', playgroundLab: 'router' },
  'vertical-player': { category: 'Media & GPU', playgroundLab: 'charts' },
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
    const meta = PACKAGE_META[slug] || { category: 'Utilities', playgroundLab: 'mcp' };

    items.push({
      id: slug,
      name: pj.name || `@agentmine/${slug}`,
      version: pj.version || '1.0.0',
      description: pj.description || '',
      category: meta.category,
      playgroundLab: meta.playgroundLab,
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
    const rawValues = String(payload.values || '14, 22, 19, 34, 48, 62, 85')
      .split(/[,\s]+/)
      .map((s) => Number(s.trim()))
      .filter((n) => Number.isFinite(n))
      .slice(0, 32);
    const nums = rawValues.length >= 2 ? rawValues : [12, 24, 19, 38, 56, 74];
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
    } else {
      const r1 = await router.execute({
        taskName: 'classify_lead',
        input: { text: 'Enterprise outage needs urgent fix' },
        l1Fn: () => ({ handled: false }),
        l2ModelId: 'jev-decisions-v1',
        l2Fn: async () => ({ confidence: scenario === 'l2_hit' ? 0.91 : 0.62, costUsd: 0.00002, result: { queue: 'ops' } }),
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
      trace.push({ step: 'Call #1 (Cold)', layer: r1.layer, costUsd: r1.costUsd, detail: `Handled in ${r1.latencyMs}ms` });

      const r2 = await router.execute({
        taskName: 'classify_lead',
        input: { text: 'Urgent billing outage on edge' },
        l1Fn: () => ({ handled: false }),
      });
      trace.push({ step: 'Call #2 (Distilled Repeat)', layer: r2.layer, costUsd: r2.costUsd, detail: `Handled in ${r2.latencyMs}ms ($0)` });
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

    const tools = mcpToolkit ? mcpToolkit.listTools() : [];
    const selectedTool = String(payload.toolName || tools[0]?.name || '');
    let mcpCallResult = null;
    if (mcpToolkit && selectedTool) {
      const readOnlyCheck = (cap) => ({
        allowed: cap === 'read',
        reason: cap === 'read' ? null : 'Playground MCP inspector is read-only.',
      });
      const rpc = await mcpToolkit.handleJsonRpc(
        {
          jsonrpc: '2.0',
          id: 1,
          method: 'tools/call',
          params: { name: selectedTool, arguments: payload.toolArgs || {} },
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
  if (Array.isArray(obj.items)) parts.push(`${obj.items.length} items returned`);
  if (Array.isArray(obj.adapters)) parts.push(`${obj.adapters.length} site adapters`);
  if (Array.isArray(obj.series)) parts.push(`${obj.series.length} tracked series`);
  if (obj.autonomyMode) parts.push(`Mode: ${obj.autonomyMode}`);
  if (obj.router?.zeroCostRatioPct !== undefined) parts.push(`L1 $0 share: ${obj.router.zeroCostRatioPct}%`);
  return parts.length > 0 ? parts.join(' · ') : 'Tool executed cleanly at $0 tokens';
}
