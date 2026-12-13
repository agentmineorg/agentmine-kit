/**
 * @agentmine/telemetry-repair — Layer-1 Triage, Disk Inbox & Batched Auto-Repair Dispatcher
 *
 * Groups related runtime errors, resource evictions, and UX frictions into
 * deduplicated batches so an AI agent fixes multiple related issues in ONE context window.
 *
 * Configurable targets:
 *   - 'antigravity': creates a tagged, grouped conversation via Antigravity's ConversationService API
 *   - 'disk_only': writes structured batches to ~/.agentmine/telemetry-inbox/<app>/
 *   - 'webhook': POSTs batch payload to a configured HTTP URL
 *   - 'cli': executes a configurable command template (e.g. Claude Code / Codex / custom)
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { TELEMETRY_CATEGORIES, redactTelemetryText, sanitizeTelemetryEvent } from './client.mjs';

const execFileAsync = promisify(execFile);

export const DEFAULT_INBOX_ROOT = path.join(os.homedir(), '.agentmine', 'telemetry-inbox');
export const DEFAULT_CONFIG_PATH = path.join(os.homedir(), '.agentmine', 'telemetry-repair.config.json');

export function fingerprintEvent(ev) {
  const cat = String(ev.category || 'runtime_error');
  const target = String(ev.target || '').replace(/:\d+:\d+$/, '').toLowerCase();
  const normMsg = String(ev.message || '')
    .toLowerCase()
    .replace(/\b\d+\b/g, '#')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 90);
  return `${cat}|${target}|${normMsg}`;
}

export function classifyEventPriority(ev) {
  switch (ev.category) {
    case TELEMETRY_CATEGORIES.RUNTIME_ERROR:
    case TELEMETRY_CATEGORIES.NETWORK_RPC_ERROR:
      return { tier: 'P1', kind: 'bug', score: 90 };
    case TELEMETRY_CATEGORIES.TAB_EVICTION:
    case TELEMETRY_CATEGORIES.RESOURCE_PRESSURE:
      return { tier: 'P1', kind: 'resource', score: 85 };
    case TELEMETRY_CATEGORIES.UX_DEAD_CLICK:
    case TELEMETRY_CATEGORIES.UX_RAGE_CLICK:
      return { tier: 'P2', kind: 'ux_friction', score: 70 };
    case TELEMETRY_CATEGORIES.UX_SLOW_FLOW:
      return { tier: 'P3', kind: 'ux_ergonomics', score: 50 };
    default:
      return { tier: 'P2', kind: 'other', score: 60 };
  }
}

export function loadRepairConfig(configPath = DEFAULT_CONFIG_PATH) {
  const defaults = {
    adapter: 'antigravity', // 'antigravity' | 'disk_only' | 'webhook' | 'cli'
    inboxRoot: DEFAULT_INBOX_ROOT,
    autoDispatch: false, // Explicit opt-in for automatic agent spawning
    batchWindowMs: 60_000,
    minBatchIssues: 1,
    maxBatchIssues: 12,
    antigravity: {
      projectId: process.env.ANTIGRAVITY_AUTOREPAIR_PROJECT_ID || process.env.ANTIGRAVITY_PROJECT_ID || '',
      conversationGroupId: 'auto-repair',
      model: 'flash',
      tags: ['auto-repair'],
    },
    webhook: {
      url: '',
      headers: {},
    },
    cli: {
      command: '',
      args: [],
    },
  };
  try {
    if (fs.existsSync(configPath)) {
      const raw = JSON.parse(fs.readFileSync(configPath, 'utf8'));
      return {
        ...defaults,
        ...raw,
        antigravity: { ...defaults.antigravity, ...(raw.antigravity || {}) },
        webhook: { ...defaults.webhook, ...(raw.webhook || {}) },
        cli: { ...defaults.cli, ...(raw.cli || {}) },
      };
    }
  } catch {}
  return defaults;
}

export function buildAutoRepairPrompt(batch) {
  const issueLines = batch.issues
    .map((iss, idx) => {
      return `${idx + 1}. [${iss.priority.tier} · ${iss.category} · ${iss.count}x] ${iss.message}` +
        (iss.target ? `\n   Target: \`${iss.target}\`` : '') +
        (iss.route ? ` · Route: \`${iss.route}\`` : '') +
        (iss.platform ? ` · Platform: ${iss.platform}` : '');
    })
    .join('\n');

  return [
    `# Auto-Repair Batch #${batch.batchId} (${batch.app} v${batch.version || 'dev'})`,
    '',
    `Received **${batch.totalEvents} telemetry event(s)** collapsed into **${batch.issues.length} unique issue(s)**.`,
    `Batch manifest saved on disk at: \`${batch.diskPath || 'in-memory'}\``,
    '',
    '## Grouped Issues (Fix Together in One Pass)',
    issueLines,
    '',
    '## Required 3-Layer Escalation Protocol',
    '1. **Layer 1 ($0 Deterministic E2E First):** Run the repo unit + Playwright E2E suite first to reproduce deterministically.',
    '2. **Layer 2 (Non-Autoregressive ML Triage):** If an E2E failure is ambiguous (DOM drift vs UX friction), classify root cause with the Layer-2 Decisions API before using generative LLM reasoning.',
    '3. **Layer 3 (Root-Cause Code Repair):** Fix all related issues in this batch cleanly, add a permanent Layer-1 regression test for every fixed defect class, verify 100% PASS, and summarize what was fixed.',
  ].join('\n');
}

export function writeBatchToDisk(batch, inboxRoot = DEFAULT_INBOX_ROOT) {
  const safeApp = String(batch.app || 'default').replace(/[^a-zA-Z0-9._-]/g, '_');
  const appDir = path.join(inboxRoot, safeApp);
  const batchesDir = path.join(appDir, 'batches');
  fs.mkdirSync(batchesDir, { recursive: true, mode: 0o700 });

  const batchFile = path.join(batchesDir, `batch-${batch.batchId}.json`);
  const withPath = { ...batch, diskPath: batchFile };
  const prompt = buildAutoRepairPrompt(withPath);
  const payload = { ...withPath, prompt };

  fs.writeFileSync(batchFile, JSON.stringify(payload, null, 2), { mode: 0o600 });
  fs.writeFileSync(path.join(appDir, 'latest-batch.json'), JSON.stringify(payload, null, 2), { mode: 0o600 });
  return payload;
}

export function appendEventsToDisk(app, events = [], inboxRoot = DEFAULT_INBOX_ROOT) {
  const safeApp = String(app || 'default').replace(/[^a-zA-Z0-9._-]/g, '_');
  const appDir = path.join(inboxRoot, safeApp);
  fs.mkdirSync(appDir, { recursive: true, mode: 0o700 });
  const ndjsonPath = path.join(appDir, 'events.ndjson');
  const lines = events.map((e) => JSON.stringify(sanitizeTelemetryEvent(e))).join('\n') + '\n';
  fs.appendFileSync(ndjsonPath, lines, { mode: 0o600 });
  return ndjsonPath;
}

/**
 * Dispatches a grouped repair batch into Antigravity via the official ConversationService API.
 * Uses projectId + tags + conversationGroupId ("auto-repair") so all auto-repair runs stay cleanly grouped.
 */
export async function dispatchToAntigravity(batch, opts = {}) {
  const lsAddress = opts.lsAddress !== undefined ? opts.lsAddress : (process.env.ANTIGRAVITY_LS_ADDRESS || '');
  const csrfToken = opts.csrfToken !== undefined ? opts.csrfToken : (process.env.ANTIGRAVITY_CSRF_TOKEN || '');
  if (!lsAddress || !csrfToken) {
    return {
      ok: false,
      skipped: true,
      reason: 'ANTIGRAVITY_LS_ADDRESS or ANTIGRAVITY_CSRF_TOKEN not set in this shell environment (batch saved to disk).',
    };
  }

  const baseUrl = lsAddress.startsWith('http') ? lsAddress.replace(/\/$/, '') : `http://${lsAddress}`;
  const headers = {
    'Content-Type': 'application/json',
    'Connect-Protocol-Version': '1',
    'x-antigravity-csrf-token': csrfToken,
  };

  const topCat = batch.issues[0]?.category || 'telemetry';
  const title = `[Auto-Repair · ${batch.app}] ${batch.issues.length} issue${batch.issues.length === 1 ? '' : 's'} (${topCat})`;
  const tags = Array.from(new Set(['auto-repair', batch.app, topCat, ...(opts.tags || [])])).filter(Boolean);
  const body = {
    title,
    model: opts.model || 'flash',
    tags,
    prompt: [{ text: batch.prompt || buildAutoRepairPrompt(batch) }],
  };
  if (opts.projectId) {
    body.projectId = opts.projectId;
  }

  const createRes = await fetch(`${baseUrl}/product.v1.ConversationService/CreateConversation`, {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
  });
  const createData = await createRes.json().catch(() => ({}));
  if (!createRes.ok) {
    return { ok: false, status: createRes.status, error: createData?.message || `HTTP ${createRes.status}` };
  }

  const convId = createData?.conversation?.id || '';
  const groupId = opts.conversationGroupId || 'auto-repair';
  if (convId && groupId) {
    await fetch(`${baseUrl}/product.v1.ConversationService/UpdateConversation`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        conversationId: convId,
        annotations: {
          title,
          tags,
          conversationGroupId: groupId,
        },
      }),
    }).catch(() => {});
  }

  return { ok: true, adapter: 'antigravity', conversationId: convId, title, tags, conversationGroupId: groupId };
}

export async function dispatchBatch(batch, config = loadRepairConfig()) {
  const adapter = config.adapter || 'disk_only';
  if (adapter === 'disk_only') {
    return { ok: true, adapter: 'disk_only', diskPath: batch.diskPath || null };
  }
  if (adapter === 'antigravity') {
    return dispatchToAntigravity(batch, config.antigravity || {});
  }
  if (adapter === 'webhook') {
    const url = config.webhook?.url;
    if (!url) return { ok: false, error: 'webhook.url is not configured' };
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(config.webhook?.headers || {}) },
      body: JSON.stringify(batch),
    });
    return { ok: res.ok, adapter: 'webhook', status: res.status };
  }
  if (adapter === 'cli') {
    const cmd = config.cli?.command;
    if (!cmd) return { ok: false, error: 'cli.command is not configured' };
    const args = (config.cli?.args || []).map((a) =>
      String(a)
        .replaceAll('{{BATCH_FILE}}', batch.diskPath || '')
        .replaceAll('{{PROMPT}}', batch.prompt || '')
    );
    const { stdout, stderr } = await execFileAsync(cmd, args, { timeout: 30_000 });
    return { ok: true, adapter: 'cli', stdout: redactTelemetryText(stdout, 500), stderr: redactTelemetryText(stderr, 500) };
  }
  return { ok: false, error: `Unknown repair adapter: ${adapter}` };
}

/**
 * Stateful Layer-1 batcher that ingests raw telemetry events, deduplicates by fingerprint,
 * writes NDJSON + batch manifests to disk, and optionally dispatches to the configured agent adapter.
 */
export function createRepairBatcher({
  app = 'agentmine-browser-bridge',
  version = '3.1.0',
  config = null,
  writeDisk = true,
} = {}) {
  const cfg = config || loadRepairConfig();
  const byFingerprint = new Map();
  let totalEvents = 0;

  function ingest(rawEvents = []) {
    const list = Array.isArray(rawEvents) ? rawEvents : [rawEvents];
    const cleanList = list.map((e) => sanitizeTelemetryEvent({ ...e, app: e.app || app, version: e.version || version }));
    if (writeDisk && cleanList.length > 0) {
      appendEventsToDisk(app, cleanList, cfg.inboxRoot);
    }
    for (const ev of cleanList) {
      totalEvents += 1;
      const fp = fingerprintEvent(ev);
      const existing = byFingerprint.get(fp);
      if (existing) {
        existing.count += 1;
        existing.lastSeen = ev.ts;
        existing.samples.push(ev);
        if (existing.samples.length > 3) existing.samples.shift();
      } else {
        byFingerprint.set(fp, {
          fingerprint: fp,
          category: ev.category,
          priority: classifyEventPriority(ev),
          severity: ev.severity,
          message: ev.message,
          target: ev.target,
          route: ev.route,
          platform: ev.platform,
          count: 1,
          firstSeen: ev.ts,
          lastSeen: ev.ts,
          samples: [ev],
        });
      }
    }
    return { ingested: cleanList.length, uniqueIssues: byFingerprint.size };
  }

  async function flushBatch({ dispatch = cfg.autoDispatch } = {}) {
    if (byFingerprint.size === 0) return null;
    const issues = [...byFingerprint.values()]
      .sort((a, b) => b.priority.score - a.priority.score || b.count - a.count)
      .slice(0, cfg.maxBatchIssues || 12);

    const batchId = `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
    let batch = {
      batchId,
      createdAt: new Date().toISOString(),
      app,
      version,
      totalEvents,
      issues,
    };

    byFingerprint.clear();
    totalEvents = 0;

    if (writeDisk) {
      batch = writeBatchToDisk(batch, cfg.inboxRoot);
    } else {
      batch.prompt = buildAutoRepairPrompt(batch);
    }

    let dispatchResult = null;
    if (dispatch) {
      dispatchResult = await dispatchBatch(batch, cfg);
    }
    return { batch, dispatchResult };
  }

  return {
    ingest,
    flushBatch,
    pendingCount: () => byFingerprint.size,
  };
}
