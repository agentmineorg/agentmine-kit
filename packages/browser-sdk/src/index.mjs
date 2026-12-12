/**
 * @agentmine/browser-sdk — Layer-1 ($0) Browser Bridge Safety Policy,
 * Declarative Recipe Validator & Unified Remote/Local Bridge Client.
 *
 * Extracted from agentmine-browser-bridge (bridge/policy.mjs, bridge/recipe-engine.mjs)
 * and agentmine-content-desk (src/bridge-account-service.mjs).
 */

import crypto from 'node:crypto';
import { createSiteAdapterRegistry, extractSiteIntelligence } from '../../site-intelligence/src/index.mjs';

export const RISK_LEVELS = Object.freeze({
  AUTONOMOUS: 'autonomous',
  CONFIRM: 'confirm',
  BLOCKED: 'blocked',
});

export const ALLOWED_ACT_TYPES = Object.freeze(['click', 'fill', 'select', 'wait_for', 'scroll', 'press_key']);

export const BLOCKED_HOSTS = Object.freeze([
  /(^|\.)checkout\.stripe\.com$/i,
  /(^|\.)billing\.stripe\.com$/i,
  /(^|\.)pay\.google\.com$/i,
  /(^|\.)payments\.google\.com$/i,
  /(^|\.)paypal\.com$/i,
  /(^|\.)paypal\.me$/i,
  /(^|\.)venmo\.com$/i,
  /(^|\.)wise\.com$/i,
  /(^|\.)revolut\.com$/i,
  /(^|\.)coinbase\.com$/i,
  /(^|\.)binance\.com$/i,
  /(^|\.)kraken\.com$/i,
  /(^|\.)chase\.com$/i,
  /(^|\.)bankofamerica\.com$/i,
  /(^|\.)wellsfargo\.com$/i,
  /(^|\.)citibank\.com$/i,
  /(^|\.)bbva\.[a-z.]+$/i,
  /(^|\.)santander\.[a-z.]+$/i,
  /(^|\.)hsbc\.[a-z.]+$/i,
  /(^|\.)bancolombia\.com$/i,
  /(^|\.)nubank\.com\.br$/i,
  /(^|\.)onlinebanking\./i,
]);

export const BLOCKED_URL_PATHS = Object.freeze([
  /\/(checkout|pay|payment|payments|billing\/pay|purchase|wire-transfer|transfer-funds|send-money)\b/i,
  /\/(delete-account|close-account|deactivate-account|terminate-account|account\/delete|eliminar-cuenta)\b/i,
]);

export const BLOCKED_ACTION_TEXT_RE =
  /\b(pay\s*now|place\s*order|confirm\s*payment|complete\s*purchase|submit\s*payment|wire\s*transfer|send\s*money|transfer\s*funds|delete\s*(my\s*)?account|permanently\s*delete\s*account|close\s*(my\s*)?account|deactivate\s*account|checkout\s*now|pagar\s*ahora|confirmar\s*pago|transferir\s*dinero|eliminar\s*(mi\s*)?cuenta|cerrar\s*(mi\s*)?cuenta)\b/i;

export const CONFIRM_ACTION_TEXT_RE =
  /\b(publish|post\s*now|schedule\s*(video|short|post)?|create\s*(new\s*)?api\s*key|generate\s*(new\s*)?(api\s*)?key|rotate\s*key|revoke\s*key|oauth|authorize\s*app|grant\s*access|save\s*permissions|delete\s*key|publicar\s*ahora|revocar\s*clave|autorizar\s*app)\b/i;

const DANGEROUS_SCHEME_RE = /^[\s\u0000-\u001f]*(?:javascript|vbscript|data)\s*:/i;

export function parseUrlSafe(rawUrl) {
  if (!rawUrl || typeof rawUrl !== 'string') return null;
  const trimmed = rawUrl.trim();
  if (!trimmed || DANGEROUS_SCHEME_RE.test(trimmed)) return null;
  try {
    const withScheme = trimmed.includes('://') ? trimmed : `https://${trimmed}`;
    const u = new URL(withScheme);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
    if (u.username || u.password) return null;
    return u;
  } catch {
    return null;
  }
}

export function normalizeDomainKey(urlOrHost) {
  const parsed = parseUrlSafe(urlOrHost);
  return parsed ? parsed.hostname.toLowerCase() : null;
}

export function isOriginBlocked(rawUrl) {
  const parsed = parseUrlSafe(rawUrl);
  if (!parsed) return { blocked: true, reason: 'Invalid, credentialed, or non-HTTP(S) URL.' };
  const host = parsed.hostname.toLowerCase();
  for (const re of BLOCKED_HOSTS) {
    if (re.test(host)) {
      return { blocked: true, reason: `Origin "${host}" is permanently blocked (payments/banking policy).` };
    }
  }
  const pathAndQuery = `${parsed.pathname}${parsed.search}`;
  for (const re of BLOCKED_URL_PATHS) {
    if (re.test(pathAndQuery)) {
      return { blocked: true, reason: `URL path "${parsed.pathname}" is permanently blocked (checkout/deletion policy).` };
    }
  }
  return { blocked: false, reason: null };
}

export function isActionBlocked({ url = '', action = '', targetLabel = '', value = '' } = {}) {
  if (url) {
    const originCheck = isOriginBlocked(url);
    if (originCheck.blocked) return originCheck;
  }
  if (targetLabel && BLOCKED_ACTION_TEXT_RE.test(String(targetLabel))) {
    return { blocked: true, reason: `Action on "${targetLabel}" is permanently blocked.` };
  }
  if (action && !ALLOWED_ACT_TYPES.includes(action)) {
    return { blocked: true, reason: `Action "${action}" is not in the allowed structured action set.` };
  }
  if (typeof value === 'string' && DANGEROUS_SCHEME_RE.test(value)) {
    return { blocked: true, reason: 'Dangerous URI schemes (javascript:/data:/vbscript:) are blocked.' };
  }
  return { blocked: false, reason: null };
}

export function evaluateDomainPolicy(rawUrl, allowlistMap = {}) {
  const parsed = parseUrlSafe(rawUrl);
  if (!parsed) return { allowed: false, level: RISK_LEVELS.BLOCKED, hostname: null, reason: 'Invalid URL.' };
  const blocked = isOriginBlocked(rawUrl);
  if (blocked.blocked) {
    return { allowed: false, level: RISK_LEVELS.BLOCKED, hostname: parsed.hostname.toLowerCase(), reason: blocked.reason };
  }
  const host = parsed.hostname.toLowerCase();
  const apex = host.startsWith('www.') ? host.slice(4) : host;
  const entry = allowlistMap[host] || (apex !== host ? allowlistMap[apex] : null);
  if (!entry || !entry.enabled) {
    return { allowed: false, level: RISK_LEVELS.BLOCKED, hostname: host, reason: `Domain "${host}" is not allowlisted (default-deny).` };
  }
  const level = entry.level === RISK_LEVELS.AUTONOMOUS ? RISK_LEVELS.AUTONOMOUS : RISK_LEVELS.CONFIRM;
  return { allowed: true, level, hostname: host, reason: null };
}

export function requiresConfirmation({ domainPolicy = RISK_LEVELS.BLOCKED, action = '', targetLabel = '', explicitConfirm = false } = {}) {
  if (domainPolicy === RISK_LEVELS.BLOCKED) return { allowed: false, confirm: false, reason: 'Domain is blocked.' };
  if (explicitConfirm || domainPolicy === RISK_LEVELS.CONFIRM) {
    return { allowed: true, confirm: true, reason: 'Requires 1-click user confirmation.' };
  }
  if (action === 'click' && targetLabel && CONFIRM_ACTION_TEXT_RE.test(String(targetLabel))) {
    return { allowed: true, confirm: true, reason: `Sensitive target "${targetLabel}" requires 1-click confirmation.` };
  }
  return { allowed: true, confirm: false, reason: null };
}

/**
 * Validates a declarative browser automation recipe against AgentMine safety policies.
 */
export function validateRecipe(recipe = {}, { allowlistMap = null } = {}) {
  const errors = [];
  if (!recipe || typeof recipe !== 'object') {
    return { valid: false, errors: ['Recipe must be an object.'] };
  }
  if (!recipe.id || !/^[a-z0-9_-]{2,64}$/i.test(String(recipe.id))) {
    errors.push('Recipe "id" must match /^[a-z0-9_-]{2,64}$/i.');
  }
  if (recipe.startUrl) {
    const originCheck = isOriginBlocked(recipe.startUrl);
    if (originCheck.blocked) errors.push(`startUrl blocked: ${originCheck.reason}`);
    else if (allowlistMap) {
      const pol = evaluateDomainPolicy(recipe.startUrl, allowlistMap);
      if (!pol.allowed) errors.push(`startUrl policy denied: ${pol.reason}`);
    }
  }
  if (!Array.isArray(recipe.steps) || recipe.steps.length === 0) {
    errors.push('Recipe must include at least one step.');
  } else if (recipe.steps.length > 50) {
    errors.push('Recipe exceeds maximum of 50 steps.');
  } else {
    recipe.steps.forEach((step, idx) => {
      if (!step || typeof step !== 'object') {
        errors.push(`Step ${idx} must be an object.`);
        return;
      }
      const act = isActionBlocked({
        url: step.url || '',
        action: step.action || '',
        targetLabel: step.targetLabel || step.label || '',
        value: step.value || '',
      });
      if (act.blocked) errors.push(`Step ${idx} blocked: ${act.reason}`);
    });
  }
  return { valid: errors.length === 0, errors };
}

/**
 * Unified Bridge Relay Client: discovers account-linked remote browsers,
 * updates workspace policies, calls remote MCP/RPC tools, and runs Site Intelligence adapters.
 */
export function createBridgeClient({
  relayOrigin = 'https://bridge.agentmine.org',
  fetchImpl = globalThis.fetch,
  cacheTtlMs = 15_000,
  maxCacheEntries = 200,
} = {}) {
  const cleanOrigin = String(relayOrigin || 'https://bridge.agentmine.org').replace(/\/+$/, '');
  const cache = new Map();

  const cacheKey = (token) => crypto.createHash('sha256').update(`${cleanOrigin}|${token}`).digest('hex');

  function setCache(k, value) {
    if (cache.size >= maxCacheEntries) {
      const firstKey = cache.keys().next().value;
      if (firstKey !== undefined) cache.delete(firstKey);
    }
    cache.set(k, { value, expiresAt: Date.now() + cacheTtlMs });
  }

  async function requestJson(url, { sessionToken, method = 'GET', body = null, timeoutMs = 6000 }) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const headers = { Authorization: `Bearer ${sessionToken}`, Accept: 'application/json' };
      if (body !== null) headers['Content-Type'] = 'application/json';
      const res = await fetchImpl(url, {
        method,
        headers,
        body: body !== null ? JSON.stringify(body) : undefined,
        signal: controller.signal,
      });
      const data = await res.json().catch(() => ({}));
      return { ok: res.ok && data?.ok !== false, status: res.status, data };
    } catch (err) {
      return { ok: false, status: 0, error: err?.message || 'Bridge relay unreachable', data: {} };
    } finally {
      clearTimeout(timer);
    }
  }

  return {
    clearCache() {
      cache.clear();
    },

    async listBrowsers({ sessionToken, force = false } = {}) {
      const token = String(sessionToken || '').trim();
      if (!token.startsWith('am_ses_')) return { ok: false, authenticated: false, workspaces: [], browsers: [] };
      const k = cacheKey(token);
      const hit = cache.get(k);
      if (!force && hit && hit.expiresAt > Date.now()) return hit.value;

      const me = await requestJson(`${cleanOrigin}/api/v1/me`, { sessionToken: token, timeoutMs: 3500 });
      if (!me.ok || !me.data?.authenticated) return { ok: false, authenticated: false, workspaces: [], browsers: [] };

      const wsList = Array.isArray(me.data.workspaces) ? me.data.workspaces.slice(0, 8) : [];
      const overviews = await Promise.all(
        wsList.map(async (ws) => {
          const wsId = String(ws.workspaceId || ws.workspace_id || ws.id || '').trim();
          if (!wsId) return null;
          const ov = await requestJson(`${cleanOrigin}/api/v1/workspaces/${encodeURIComponent(wsId)}/overview`, {
            sessionToken: token,
            timeoutMs: 3500,
          });
          if (!ov.ok) return null;
          return {
            workspaceId: wsId,
            workspaceName: String(ov.data?.workspace?.name || ws.workspaceName || ws.workspace_name || ws.name || 'Workspace'),
            browsers: Array.isArray(ov.data?.browsers) ? ov.data.browsers.filter((b) => !b.revoked_at) : [],
            policies: ov.data?.policies && typeof ov.data.policies === 'object' ? ov.data.policies : {},
          };
        })
      );

      const browsers = [];
      for (const ov of overviews) {
        if (!ov) continue;
        for (const b of ov.browsers) {
          browsers.push({
            id: `remote:${ov.workspaceId}:${b.id}`,
            workspaceId: ov.workspaceId,
            workspaceName: ov.workspaceName,
            browserId: b.id,
            name: String(b.name || 'Connected Chrome'),
            online: Boolean(b.online),
            lastSeenAt: b.last_seen_at || '',
            device: b.device && typeof b.device === 'object' ? b.device : null,
            policies: ov.policies,
          });
        }
      }
      browsers.sort((a, b) => Number(b.online) - Number(a.online) || String(b.lastSeenAt).localeCompare(String(a.lastSeenAt)));

      const value = {
        ok: true,
        authenticated: true,
        workspaces: overviews.filter(Boolean).map((o) => ({
          workspaceId: o.workspaceId,
          workspaceName: o.workspaceName,
          browserCount: o.browsers.length,
          policies: o.policies,
        })),
        browsers,
      };
      setCache(k, value);
      return value;
    },

    async grantDomains({ sessionToken, workspaceId, domains = [], level = 'autonomous' } = {}) {
      const cleanDomains = [...new Set(domains.map((d) => normalizeDomainKey(d)).filter(Boolean))];
      const policies = {};
      const rejectedDomains = [];
      for (const d of cleanDomains) {
        const check = isOriginBlocked(d);
        if (check.blocked) {
          rejectedDomains.push({ domain: d, reason: check.reason });
          continue;
        }
        policies[d] = { enabled: true, level: level === 'confirm' ? 'confirm' : 'autonomous' };
      }
      if (Object.keys(policies).length === 0) {
        return { ok: false, allowedDomains: [], rejectedDomains, error: 'No eligible domains to grant.' };
      }
      const res = await requestJson(`${cleanOrigin}/api/v1/workspaces/${encodeURIComponent(workspaceId)}/policies`, {
        sessionToken,
        method: 'PUT',
        body: { policies },
      });
      if (res.ok) cache.delete(cacheKey(sessionToken));
      return res.ok
        ? { ok: true, workspaceId, allowedDomains: Object.keys(policies), rejectedDomains, policies: res.data?.policies || policies }
        : { ok: false, allowedDomains: [], rejectedDomains, error: res.data?.error || res.error };
    },

    async renameBrowser({ sessionToken, workspaceId, browserId, name } = {}) {
      const cleanName = String(name || '').trim().slice(0, 80);
      if (!workspaceId || !browserId || !cleanName) {
        return { ok: false, error: 'Workspace, browser, and a non-empty name are required.' };
      }
      const res = await requestJson(
        `${cleanOrigin}/api/v1/workspaces/${encodeURIComponent(workspaceId)}/browsers/${encodeURIComponent(browserId)}`,
        { sessionToken, method: 'PATCH', body: { name: cleanName }, timeoutMs: 6000 }
      );
      if (res.ok) cache.delete(cacheKey(sessionToken));
      return res.ok
        ? { ok: true, browser: res.data?.browser || { id: browserId, name: cleanName } }
        : { ok: false, error: res.data?.error || res.error || `Could not rename browser (HTTP ${res.status}).` };
    },

    async removeBrowser({ sessionToken, workspaceId, browserId } = {}) {
      if (!workspaceId || !browserId) {
        return { ok: false, error: 'Workspace and browser are required.' };
      }
      const res = await requestJson(
        `${cleanOrigin}/api/v1/workspaces/${encodeURIComponent(workspaceId)}/browsers/${encodeURIComponent(browserId)}`,
        { sessionToken, method: 'DELETE', timeoutMs: 6000 }
      );
      if (res.ok) cache.delete(cacheKey(sessionToken));
      return res.ok
        ? { ok: true, removedBrowserId: browserId }
        : { ok: false, error: res.data?.error || res.error || `Could not remove browser (HTTP ${res.status}).` };
    },

    async callTool({ sessionToken, workspaceId, browserId = '', method, params = {}, timeoutMs = 20_000 } = {}) {
      const payloadParams = { ...params };
      delete payloadParams._principal;
      if (browserId) payloadParams.browserId = browserId;
      const res = await requestJson(`${cleanOrigin}/api/v1/workspaces/${encodeURIComponent(workspaceId)}/rpc`, {
        sessionToken,
        method: 'POST',
        body: { method, params: payloadParams },
        timeoutMs,
      });
      if (!res.ok) throw new Error(res.data?.error || res.error || `RPC ${method} failed`);
      return res.data?.result ?? res.data;
    },

    async inspectUrlWithIntelligence({ sessionToken, workspaceId, browserId = '', url, registry = createSiteAdapterRegistry(), tracker = null } = {}) {
      const tab = await this.callTool({
        sessionToken,
        workspaceId,
        browserId,
        method: 'browser_ensure_tab',
        params: { url, activate: false },
      });
      const snapshot = await this.callTool({
        sessionToken,
        workspaceId,
        browserId,
        method: 'browser_snapshot_a11y',
        params: { tabId: tab.tabId },
      });
      const intel = extractSiteIntelligence(snapshot, { url: tab.url || url, title: tab.title || '', registry });
      if (tracker && intel.ok) {
        for (const item of intel.items.slice(0, 10)) {
          const entityId = `${intel.platform}:${item.author || 'post'}:${crypto.createHash('sha256').update(item.text).digest('hex').slice(0, 8)}`;
          tracker.recordSnapshot({
            entityId,
            label: item.text.slice(0, 64),
            platform: intel.platform,
            entityType: item.entityType,
            url: item.url,
            metrics: item.stats,
          });
        }
      }
      return intel;
    },
  };
}
