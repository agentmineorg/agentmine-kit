/**
 * @agentmine/autonomy-core — Glass-Box L1 / L2 / L3 Autonomy Foundation
 *
 * Reusable zero-dependency primitives for autonomous AgentMine applications:
 *  - DecisionLadder: L1 deterministic ($0) -> L2 cheap classifier -> L3 capped LLM
 *  - CausalAuditLedger: Glass-Box history with detected_at, resolved_at, causal_link
 *  - sanitizeUiPatch: Declarative UI self-personalization guard (blocks scripts/HTML)
 *  - AutonomyModeController: autonomous / approval / manual modes
 *  - createRbacEngine: Multi-tenant / multi-role permission enforcement
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export function createId(prefix = 'id') {
  return `${prefix}_${Date.now().toString(36)}_${crypto.randomBytes(3).toString('hex')}`;
}

export class DecisionLadder {
  constructor({
    confidenceThreshold = 0.8,
    dailyL3BudgetUsd = 1.0,
    dailyL3CallCap = 25,
  } = {}) {
    this.config = { confidenceThreshold, dailyL3BudgetUsd, dailyL3CallCap };
    this.metrics = {
      l1Calls: 0,
      l2Calls: 0,
      l3Calls: 0,
      l3CostUsd: 0,
      cacheHits: 0,
    };
    this.cache = new Map();
  }

  runL1(taskName, fn) {
    const t0 = performance.now();
    const result = fn();
    this.metrics.l1Calls += 1;
    return {
      layer: 'L1',
      task: taskName,
      costUsd: 0,
      latencyMs: Number((performance.now() - t0).toFixed(2)),
      result,
    };
  }

  async escalate({ taskName, cacheKey = null, l1Fn = null, l2Fn = null, l3Fn = null, estimatedL3CostUsd = 0.01 } = {}) {
    if (cacheKey && this.cache.has(cacheKey)) {
      this.metrics.cacheHits += 1;
      return { layer: 'CACHE', task: taskName, costUsd: 0, cacheHit: true, result: this.cache.get(cacheKey) };
    }

    if (typeof l1Fn === 'function') {
      const l1 = await l1Fn();
      if (l1 && l1.handled) {
        this.metrics.l1Calls += 1;
        if (cacheKey) this.cache.set(cacheKey, l1.result);
        return { layer: 'L1', task: taskName, costUsd: 0, confidence: 1, result: l1.result };
      }
    }

    if (typeof l2Fn === 'function') {
      const l2 = await l2Fn();
      this.metrics.l2Calls += 1;
      if (l2 && Number(l2.confidence || 0) >= this.config.confidenceThreshold) {
        if (cacheKey) this.cache.set(cacheKey, l2.result);
        return { layer: 'L2', task: taskName, costUsd: Number(l2.costUsd || 0), confidence: l2.confidence, result: l2.result };
      }
    }

    if (typeof l3Fn === 'function') {
      if (
        this.metrics.l3Calls >= this.config.dailyL3CallCap ||
        this.metrics.l3CostUsd + estimatedL3CostUsd > this.config.dailyL3BudgetUsd
      ) {
        const err = new Error(`L3 daily governance cap reached (${this.metrics.l3Calls}/${this.config.dailyL3CallCap} calls, $${this.metrics.l3CostUsd.toFixed(4)}/${this.config.dailyL3BudgetUsd} USD).`);
        err.code = 'L3_BUDGET_CAP';
        throw err;
      }
      const l3 = await l3Fn();
      const cost = Number(l3?.costUsd ?? estimatedL3CostUsd);
      this.metrics.l3Calls += 1;
      this.metrics.l3CostUsd = Number((this.metrics.l3CostUsd + cost).toFixed(6));
      const payload = l3?.result !== undefined ? l3.result : l3;
      if (cacheKey) this.cache.set(cacheKey, payload);
      return { layer: 'L3', task: taskName, costUsd: cost, result: payload };
    }

    return { layer: 'NONE', task: taskName, costUsd: 0, result: null };
  }

  getMetrics() {
    return { ...this.metrics, config: { ...this.config } };
  }
}

export class CausalAuditLedger {
  constructor({ filePath = null, maxEntries = 200 } = {}) {
    this.filePath = filePath;
    this.maxEntries = maxEntries;
    this.entries = [];
    this._load();
  }

  _load() {
    if (!this.filePath || !fs.existsSync(this.filePath)) return;
    try {
      const parsed = JSON.parse(fs.readFileSync(this.filePath, 'utf8'));
      if (Array.isArray(parsed)) this.entries = parsed;
    } catch {
      this.entries = [];
    }
  }

  _save() {
    if (!this.filePath) return;
    fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
    fs.writeFileSync(this.filePath, JSON.stringify(this.entries.slice(0, this.maxEntries), null, 2));
  }

  record({
    title,
    causalLink,
    layer = 'L1',
    status = 'active',
    detectedAt = new Date().toISOString(),
    resolvedAt = new Date().toISOString(),
    meta = {},
  }) {
    if (!title || !causalLink) {
      throw new Error('CausalAuditLedger.record requires both title and causalLink for Glass-Box transparency.');
    }
    const item = {
      id: createId('audit'),
      title: String(title).slice(0, 140),
      causal_link: String(causalLink).slice(0, 300),
      layer,
      status,
      detected_at: detectedAt,
      resolved_at: resolvedAt,
      meta,
    };
    this.entries.unshift(item);
    if (this.entries.length > this.maxEntries) this.entries = this.entries.slice(0, this.maxEntries);
    this._save();
    return item;
  }

  list({ page = 0, pageSize = 20, query = '' } = {}) {
    const q = String(query || '').trim().toLowerCase();
    const filtered = q
      ? this.entries.filter((e) => `${e.title} ${e.causal_link}`.toLowerCase().includes(q))
      : this.entries;
    const start = Math.max(0, page) * Math.max(1, pageSize);
    return {
      total: filtered.length,
      items: filtered.slice(start, start + pageSize),
    };
  }
}

const ALLOWED_MODES = new Set(['autonomous', 'approval', 'manual']);

export class AutonomyModeController {
  constructor(initialMode = 'autonomous') {
    this.mode = ALLOWED_MODES.has(initialMode) ? initialMode : 'autonomous';
  }

  setMode(nextMode) {
    if (!ALLOWED_MODES.has(nextMode)) {
      throw new Error(`Invalid autonomy mode "${nextMode}". Allowed: autonomous, approval, manual.`);
    }
    this.mode = nextMode;
    return this.mode;
  }

  canExecuteAutomatically() {
    return this.mode === 'autonomous';
  }

  requiresHumanApproval() {
    return this.mode === 'approval';
  }
}

/**
 * Declarative UI patch sanitizer: permits only safe typed keys (density, theme, quick_actions, defaults),
 * stripping executable HTML/JS payloads so self-personalization can never inject unsafe code.
 */
export function sanitizeUiPatch(patch = {}) {
  if (!patch || typeof patch !== 'object' || Array.isArray(patch)) {
    throw new Error('UI patch must be a plain object.');
  }
  const FORBIDDEN_PATTERN = /<\s*script|javascript:|on\w+\s*=|eval\(|Function\(/i;
  const serialized = JSON.stringify(patch);
  if (FORBIDDEN_PATTERN.test(serialized)) {
    throw new Error('Rejected unsafe executable payload in UI patch.');
  }

  const out = {};
  if (['comfortable', 'compact'].includes(patch.density)) out.density = patch.density;
  if (['dark', 'light', 'system'].includes(patch.theme)) out.theme = patch.theme;
  if (patch.defaults && typeof patch.defaults === 'object' && !Array.isArray(patch.defaults)) {
    out.defaults = {};
    for (const [k, v] of Object.entries(patch.defaults)) {
      if (/^[a-zA-Z0-9_]{1,40}$/.test(k) && ['string', 'number', 'boolean'].includes(typeof v)) {
        out.defaults[k] = typeof v === 'string' ? v.slice(0, 80) : v;
      }
    }
  }
  return out;
}

export function createRbacEngine(roleDefinitions = []) {
  const rolesById = new Map();
  for (const def of roleDefinitions) {
    rolesById.set(def.id, { ...def, permissionsSet: new Set(def.permissions || []) });
  }

  return {
    listRoles() {
      return roleDefinitions.map(({ id, label, description, permissions }) => ({
        id,
        label,
        description,
        permissions: [...(permissions || [])],
      }));
    },
    resolveRole(req, fallbackRole = roleDefinitions[0]?.id) {
      const headerRole = String(req?.headers?.['x-user-role'] || '').trim().toLowerCase();
      if (headerRole && rolesById.has(headerRole)) return headerRole;
      return rolesById.has(fallbackRole) ? fallbackRole : roleDefinitions[0]?.id;
    },
    hasPermission(role, permission) {
      const def = rolesById.get(role);
      if (!def) return false;
      return def.permissionsSet.has('*') || def.permissionsSet.has(permission);
    },
    assertPermission(role, permission) {
      if (!this.hasPermission(role, permission)) {
        const err = new Error(`Role "${role}" lacks permission "${permission}".`);
        err.statusCode = 403;
        err.code = 'FORBIDDEN_ROLE';
        throw err;
      }
      return {
        allowed: true,
      };
    },
  };
}

/**
 * Layer-1 ($0) Self-Observing Friction Detector & Autonomous Improvement Queue.
 * Tracks multi-click friction (>=4 clicks to reach an action), runtime errors, live DOM layout defects,
 * and Admin/user friction reports — automatically promoting recurring bottlenecks into 1-tap shortcuts
 * or structured MCP-readable Auto-Fix proposals for autonomous coding agents.
 */
export function createFrictionEngine({ filePath = null, maxSignals = 300, maxProposals = 100 } = {}) {
  let state = { signals: [], proposals: [], pinnedShortcuts: [] };

  function load() {
    if (!filePath || !fs.existsSync(filePath)) return;
    try {
      const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
      if (parsed && typeof parsed === 'object') {
        state = {
          signals: Array.isArray(parsed.signals) ? parsed.signals : [],
          proposals: Array.isArray(parsed.proposals) ? parsed.proposals : [],
          pinnedShortcuts: Array.isArray(parsed.pinnedShortcuts) ? parsed.pinnedShortcuts : [],
        };
      }
    } catch {
      state = { signals: [], proposals: [], pinnedShortcuts: [] };
    }
  }

  function save() {
    if (!filePath) return;
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    const tmp = `${filePath}.tmp.${process.pid}.${crypto.randomBytes(4).toString('hex')}`;
    fs.writeFileSync(tmp, JSON.stringify(state, null, 2));
    fs.renameSync(tmp, filePath);
  }

  load();

  function upsertProposal({ signature, category, title, detail, actionType = 'agent_fix', targetTab = '', targetSub = '', label = '' }) {
    const existing = state.proposals.find((p) => p.signature === signature && p.status === 'open');
    const now = new Date().toISOString();
    if (existing) {
      existing.occurrences += 1;
      existing.lastSeenAt = now;
      if (detail) existing.detail = detail;
      save();
      return existing;
    }
    const proposal = {
      id: createId('prop'),
      signature,
      category,
      title: String(title || 'Detected UX Friction').slice(0, 140),
      detail: String(detail || '').slice(0, 400),
      actionType, // 'pin_shortcut' | 'agent_fix'
      targetTab: String(targetTab || ''),
      targetSub: String(targetSub || ''),
      shortcutLabel: String(label || '').slice(0, 40),
      status: 'open', // 'open' | 'applied' | 'resolved' | 'dismissed'
      occurrences: 1,
      detectedAt: now,
      lastSeenAt: now,
      resolvedAt: null,
    };
    state.proposals.unshift(proposal);
    if (state.proposals.length > maxProposals) state.proposals = state.proposals.slice(0, maxProposals);
    save();
    return proposal;
  }

  return {
    recordSignal({
      type = 'user_feedback',
      detail = '',
      tab = '',
      sub = '',
      label = '',
      clickCount = 0,
      clickPath = [],
      viewport = '',
      actor = 'user',
    } = {}) {
      const now = new Date().toISOString();
      const sig = {
        id: createId('sig'),
        type: String(type || 'user_feedback'),
        detail: String(detail || '').slice(0, 400),
        tab: String(tab || ''),
        sub: String(sub || ''),
        label: String(label || '').slice(0, 60),
        clickCount: Math.max(0, Number(clickCount) || 0),
        clickPath: Array.isArray(clickPath) ? clickPath.slice(-8).map((s) => String(s).slice(0, 40)) : [],
        viewport: String(viewport || ''),
        actor: String(actor || 'user'),
        createdAt: now,
      };
      state.signals.unshift(sig);
      if (state.signals.length > maxSignals) state.signals = state.signals.slice(0, maxSignals);

      let proposal = null;
      if (sig.type === 'multi_click_friction' && sig.clickCount >= 4) {
        const dest = sig.label || `${sig.tab}${sig.sub ? ` / ${sig.sub}` : ''}` || 'Frequent Action';
        proposal = upsertProposal({
          signature: `shortcut:${sig.tab}:${sig.sub}:${dest}`,
          category: 'Workflow Friction',
          title: `Promote "${dest}" to 1-Tap Shortcut`,
          detail: `Took ${sig.clickCount} clicks (${sig.clickPath.join(' -> ')}). Pinning reduces this to 1 tap.`,
          actionType: 'pin_shortcut',
          targetTab: sig.tab,
          targetSub: sig.sub,
          label: dest,
        });
      } else if (sig.type === 'ui_defect_detected') {
        proposal = upsertProposal({
          signature: `ui:${sig.tab}:${sig.detail.slice(0, 60)}`,
          category: 'Live UI Defect',
          title: `Auto-Detected UI Defect on ${sig.tab || 'current screen'}`,
          detail: sig.detail,
          actionType: 'agent_fix',
          targetTab: sig.tab,
          targetSub: sig.sub,
        });
      } else if (sig.type === 'runtime_error') {
        proposal = upsertProposal({
          signature: `err:${sig.detail.slice(0, 60)}`,
          category: 'Runtime Error',
          title: `Runtime Error Captured (${sig.tab || 'app'})`,
          detail: sig.detail,
          actionType: 'agent_fix',
          targetTab: sig.tab,
        });
      } else if (sig.type === 'user_feedback' && sig.detail.trim()) {
        proposal = upsertProposal({
          signature: `fb:${sig.tab}:${sig.detail.toLowerCase().slice(0, 50)}`,
          category: 'Admin / User Report',
          title: sig.detail.slice(0, 90),
          detail: `Reported on ${sig.tab || 'app'} (${sig.viewport || 'unknown viewport'})${sig.clickPath.length ? ` after: ${sig.clickPath.join(' -> ')}` : ''}`,
          actionType: 'agent_fix',
          targetTab: sig.tab,
          targetSub: sig.sub,
        });
      } else {
        save();
      }
      return { signal: sig, proposal };
    },

    applyProposal(id, { resolutionNote = '' } = {}) {
      const prop = state.proposals.find((p) => p.id === id);
      if (!prop) return null;
      const now = new Date().toISOString();
      if (prop.actionType === 'pin_shortcut' && prop.targetTab) {
        const exists = state.pinnedShortcuts.some((s) => s.tab === prop.targetTab && s.sub === prop.targetSub);
        if (!exists) {
          state.pinnedShortcuts.push({
            id: createId('pin'),
            label: prop.shortcutLabel || prop.targetTab,
            tab: prop.targetTab,
            sub: prop.targetSub,
            pinnedAt: now,
          });
        }
        prop.status = 'applied';
      } else {
        prop.status = 'resolved';
      }
      prop.resolvedAt = now;
      if (resolutionNote) prop.resolutionNote = String(resolutionNote).slice(0, 240);
      save();
      return prop;
    },

    dismissProposal(id) {
      const prop = state.proposals.find((p) => p.id === id);
      if (!prop) return null;
      prop.status = 'dismissed';
      prop.resolvedAt = new Date().toISOString();
      save();
      return prop;
    },

    list({ status = '' } = {}) {
      const proposals = status ? state.proposals.filter((p) => p.status === status) : state.proposals;
      return {
        proposals: [...proposals],
        pinnedShortcuts: [...state.pinnedShortcuts],
        signalCount: state.signals.length,
        openCount: state.proposals.filter((p) => p.status === 'open').length,
      };
    },
  };
}
