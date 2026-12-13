/**
 * AgentMine Browser Bridge v3.0 — Unified Filesystem-Graph Permission Engine
 *
 * Shared pure-ESM core used identically by:
 *   - Cloudflare Durable Object (`site/src/relay-do.js`)
 *   - Browser Extension Service Worker (`extension/background/service-worker.js`)
 *   - Unified Bridge UI (`shared/bridge-ui/`)
 *
 * Standard Filesystem Glossary:
 *   Folder · Shared Folder · Link · View · Rule · Script · Template · Key · Log
 */

export const NODE_TYPES = Object.freeze({
  FOLDER: 'folder',
  SITE: 'site',
  BROWSER: 'browser',
  ACTOR: 'actor',
  MEDIA_FOLDER: 'media_folder',
  SCRIPT: 'script',
  KEY: 'key',
});

export const RULE_ACTIONS = Object.freeze({
  READ: 'read',
  DRAFT: 'draft',
  ACT: 'act',
  PUBLISH: 'publish',
});

export const OVERSIGHT_MODES = Object.freeze({
  ASK: 'ask',
  AUTO: 'auto',
});

export const ENGINE_LAYERS = Object.freeze({
  L1: 'L1', // Deterministic $0 Script / DOM rules
  L2: 'L2', // Non-autoregressive Decision / Classifier API
  L3: 'L3', // Autoregressive LLM (planning / creative)
});

export const FOLDER_ROLES = Object.freeze({
  OWNER: 'owner',
  OPERATOR: 'operator',
  VIEWER: 'viewer',
});

export const VIEW_MODES = Object.freeze({
  BY_FOLDER: 'by_folder',
  BY_SITE: 'by_site',
  BY_APP: 'by_app',
  BY_BROWSER: 'by_browser',
  ACTIVE: 'active',
});

function genId(prefix) {
  const rand =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().replace(/-/g, '').slice(0, 10)
      : Math.random().toString(36).slice(2, 12);
  return `${prefix}_${rand}`;
}

export function normalizeSiteDomain(raw = '') {
  const s = String(raw || '').trim().toLowerCase();
  if (!s) return '';
  try {
    const u = s.includes('://') ? new URL(s) : new URL(`https://${s}`);
    return u.hostname.replace(/^www\./, '');
  } catch {
    return s.replace(/^https?:\/\//, '').replace(/^www\./, '').split('/')[0].split(':')[0];
  }
}

export const STANDARD_FOLDERS = Object.freeze([
  { id: 'fld_sys_projects', slug: 'projects', name: 'projects', purpose: 'projects', description: 'Permission rules and project workflows' },
  { id: 'fld_sys_sites', slug: 'sites', name: 'sites', purpose: 'sites', description: 'Reusable website groups and allowed domains' },
  { id: 'fld_sys_ai', slug: 'ai', name: 'ai', purpose: 'ai', description: 'AI model connections and fallback priority chain' },
  { id: 'fld_sys_templates', slug: 'templates', name: 'templates', purpose: 'templates', description: 'Reusable starter folder templates' },
]);

export function isSystemFolder(folder) {
  if (!folder) return false;
  return folder.id === 'fld_root' || folder.parentId === null || Boolean(folder.system);
}

export function ensureStandardTree(graph) {
  if (!graph || !Array.isArray(graph.folders)) return graph;
  const now = new Date().toISOString();
  const rootId = graph.rootFolderId || 'fld_root';
  for (const spec of STANDARD_FOLDERS) {
    let existing = graph.folders.find(
      (f) => f.id === spec.id || (f.parentId === rootId && String(f.slug || f.name || '').toLowerCase() === spec.slug)
    );
    if (!existing) {
      graph.folders.push({
        id: spec.id,
        parentId: rootId,
        name: spec.name,
        slug: spec.slug,
        purpose: spec.purpose,
        description: spec.description,
        system: true,
        shared: false,
        paused: false,
        defaultBrowserId: '',
        defaultTtlHours: null,
        members: [],
        createdAt: now,
        updatedAt: now,
      });
    } else {
      existing.system = true;
      existing.slug = spec.slug;
      existing.purpose = spec.purpose;
      if (!existing.description) existing.description = spec.description;
    }
  }
  return graph;
}

export function getStandardFolder(graph, slug) {
  if (!graph?.folders) return null;
  const clean = String(slug || '').toLowerCase();
  return (
    graph.folders.find((f) => f.slug === clean || f.purpose === clean || f.id === `fld_sys_${clean}`) || null
  );
}

export function getFolderPath(graph, folderId) {
  const chain = getFolderAncestors(graph, folderId).reverse();
  return chain;
}

export function createEmptyGraph(rootName = 'Root', { standardTree = false } = {}) {
  const now = new Date().toISOString();
  const graph = {
    version: 3,
    rootFolderId: 'fld_root',
    globalPaused: false,
    folders: [
      {
        id: 'fld_root',
        parentId: null,
        name: String(rootName || 'Root'),
        system: true,
        shared: false,
        paused: false,
        defaultBrowserId: '',
        defaultTtlHours: null,
        members: [],
        createdAt: now,
        updatedAt: now,
      },
    ],
    items: [],
    links: [],
    rules: [],
  };
  if (standardTree) ensureStandardTree(graph);
  return graph;
}

export function ensureGraph(input, rootName = 'Root', { standardTree = false } = {}) {
  if (!input || typeof input !== 'object' || !Array.isArray(input.folders)) {
    return createEmptyGraph(rootName, { standardTree });
  }
  const graph = {
    version: 3,
    rootFolderId: input.rootFolderId || 'fld_root',
    globalPaused: Boolean(input.globalPaused),
    folders: Array.isArray(input.folders) ? input.folders.map((f) => ({ ...f, members: Array.isArray(f.members) ? [...f.members] : [] })) : [],
    items: Array.isArray(input.items) ? input.items.map((it) => ({ ...it, meta: { ...(it.meta || {}) } })) : [],
    links: Array.isArray(input.links) ? input.links.map((l) => ({ ...l })) : [],
    rules: Array.isArray(input.rules)
      ? input.rules.map((r) => ({
          ...r,
          actors: Array.isArray(r.actors) ? r.actors.map((a) => ({ ...a })) : undefined,
          actions: Array.isArray(r.actions) ? [...r.actions] : undefined,
          siteRefs: Array.isArray(r.siteRefs) ? r.siteRefs.map((s) => ({ ...s })) : [],
          executionStats: r.executionStats ? { ...r.executionStats, recentRuns: Array.isArray(r.executionStats.recentRuns) ? [...r.executionStats.recentRuns] : [] } : undefined,
        }))
      : [],
  };
  if (!graph.folders.some((f) => f.id === graph.rootFolderId)) {
    const now = new Date().toISOString();
    graph.folders.unshift({
      id: graph.rootFolderId,
      parentId: null,
      name: String(rootName || 'Root'),
      system: true,
      shared: false,
      paused: false,
      defaultBrowserId: '',
      defaultTtlHours: null,
      members: [],
      createdAt: now,
      updatedAt: now,
    });
  } else {
    const root = graph.folders.find((f) => f.id === graph.rootFolderId);
    if (root) root.system = true;
  }
  if (standardTree) ensureStandardTree(graph);
  return graph;
}

export function getFolderById(graph, folderId) {
  return graph.folders.find((f) => f.id === folderId) || null;
}

export function getFolderAncestors(graph, folderId) {
  const chain = [];
  const seen = new Set();
  let cur = getFolderById(graph, folderId);
  while (cur && !seen.has(cur.id)) {
    seen.add(cur.id);
    chain.push(cur);
    cur = cur.parentId ? getFolderById(graph, cur.parentId) : null;
  }
  return chain;
}

export function isFolderEffectivelyPaused(graph, folderId) {
  if (graph.globalPaused) return true;
  const chain = getFolderAncestors(graph, folderId);
  return chain.some((f) => Boolean(f.paused));
}

export function isRuleExpired(rule, nowMs = Date.now()) {
  if (!rule?.expiresAt) return false;
  const ts = Date.parse(rule.expiresAt);
  return Number.isFinite(ts) && ts <= nowMs;
}

export function isRuleEffectivelyActive(graph, rule, nowMs = Date.now()) {
  if (!rule || rule.paused) return false;
  if (isRuleExpired(rule, nowMs)) return false;
  if (isFolderEffectivelyPaused(graph, rule.folderId || graph.rootFolderId)) return false;
  return true;
}

/**
 * Returns the nearest Shared Folder boundary containing folderId (or null if purely private).
 */
export function getSharedBoundaryFolder(graph, folderId) {
  const ancestors = getFolderAncestors(graph, folderId);
  return ancestors.find((f) => Boolean(f.shared)) || null;
}

/**
 * DAG Cycle Detection: returns true if linking sourceFolderId -> targetFolderId would create a cycle.
 */
export function wouldCreateCycle(graph, sourceFolderId, targetFolderId) {
  if (!sourceFolderId || !targetFolderId) return false;
  if (sourceFolderId === targetFolderId) return true;

  // Check if sourceFolderId is reachable starting from targetFolderId via child folders OR links
  const visited = new Set();
  const stack = [targetFolderId];
  while (stack.length > 0) {
    const cur = stack.pop();
    if (cur === sourceFolderId) return true;
    if (visited.has(cur)) continue;
    visited.add(cur);

    // Child folders
    for (const f of graph.folders) {
      if (f.parentId === cur) stack.push(f.id);
    }
    // Outgoing folder links
    for (const l of graph.links) {
      if (l.folderId === cur && l.targetType === 'folder') {
        stack.push(l.targetId);
      }
    }
  }
  return false;
}

/**
 * Validates that a Link inside a Shared Folder cannot silently cross out into a private folder.
 */
export function validateLinkCreation(graph, { folderId, targetType, targetId, approvedCrossBoundary = false }) {
  const sourceFolder = getFolderById(graph, folderId);
  if (!sourceFolder) {
    return { ok: false, code: 'FOLDER_NOT_FOUND', error: `Source folder not found: ${folderId}` };
  }
  if (targetType === 'folder') {
    const targetFolder = getFolderById(graph, targetId);
    if (!targetFolder) {
      return { ok: false, code: 'TARGET_NOT_FOUND', error: `Target folder not found: ${targetId}` };
    }
    if (wouldCreateCycle(graph, folderId, targetId)) {
      return {
        ok: false,
        code: 'GRAPH_CYCLE_DETECTED',
        error: `Cannot link "${targetFolder.name}" into "${sourceFolder.name}" because it would create a circular loop.`,
      };
    }
    const sourceBoundary = getSharedBoundaryFolder(graph, folderId);
    const targetBoundary = getSharedBoundaryFolder(graph, targetId);
    if (sourceBoundary && (!targetBoundary || targetBoundary.id !== sourceBoundary.id) && !approvedCrossBoundary) {
      return {
        ok: false,
        code: 'CROSS_BOUNDARY_APPROVAL_REQUIRED',
        error: `Linking "${targetFolder.name}" into shared folder "${sourceBoundary.name}" crosses a security boundary and requires Owner approval.`,
      };
    }
  } else if (targetType === 'item') {
    const targetItem = graph.items.find((it) => it.id === targetId);
    if (!targetItem) {
      return { ok: false, code: 'TARGET_NOT_FOUND', error: `Target item not found: ${targetId}` };
    }
    const sourceBoundary = getSharedBoundaryFolder(graph, folderId);
    const targetBoundary = getSharedBoundaryFolder(graph, targetItem.folderId);
    if (sourceBoundary && (!targetBoundary || targetBoundary.id !== sourceBoundary.id) && !approvedCrossBoundary) {
      return {
        ok: false,
        code: 'CROSS_BOUNDARY_APPROVAL_REQUIRED',
        error: `Linking "${targetItem.name}" into shared folder "${sourceBoundary.name}" crosses a security boundary and requires Owner approval.`,
      };
    }
  } else {
    return { ok: false, code: 'INVALID_TARGET_TYPE', error: 'Link targetType must be "folder" or "item".' };
  }
  return { ok: true };
}

export function createFolder(graph, { parentId, name, shared = false, defaultBrowserId = '', defaultTtlHours = null } = {}) {
  const cleanName = String(name || '').trim();
  if (!cleanName) throw new Error('Folder name is required.');
  const parent = parentId ? getFolderById(graph, parentId) : getFolderById(graph, graph.rootFolderId);
  const now = new Date().toISOString();
  const folder = {
    id: genId('fld'),
    parentId: parent ? parent.id : graph.rootFolderId,
    name: cleanName.slice(0, 80),
    shared: Boolean(shared),
    paused: false,
    defaultBrowserId: String(defaultBrowserId || ''),
    defaultTtlHours: defaultTtlHours ? Number(defaultTtlHours) : null,
    members: [],
    createdAt: now,
    updatedAt: now,
  };
  graph.folders.push(folder);
  return folder;
}

export function createItem(graph, { folderId, type, name, meta = {}, sortOrder = null } = {}) {
  const targetFolderId = folderId && getFolderById(graph, folderId) ? folderId : graph.rootFolderId;
  const cleanType = String(type || '').trim();
  if (!Object.values(NODE_TYPES).includes(cleanType)) {
    throw new Error(`Invalid item type: ${cleanType}`);
  }
  const cleanName = String(name || '').trim() || cleanType;
  const siblings = graph.items.filter((it) => it.folderId === targetFolderId && it.type === cleanType);
  const order = Number.isFinite(Number(sortOrder)) ? Number(sortOrder) : siblings.length;
  const now = new Date().toISOString();
  const item = {
    id: genId(cleanType === 'key' ? 'key' : cleanType === 'site' ? 'sit' : 'itm'),
    folderId: targetFolderId,
    type: cleanType,
    name: cleanName.slice(0, 120),
    meta: { ...meta },
    sortOrder: order,
    createdAt: now,
    updatedAt: now,
  };
  if (cleanType === NODE_TYPES.SITE) {
    item.meta.domain = normalizeSiteDomain(meta.domain || cleanName);
    item.name = item.meta.domain || item.name;
  }
  graph.items.push(item);
  return item;
}

export function createLink(graph, { folderId, targetType, targetId, label = '', approvedCrossBoundary = false } = {}) {
  const targetFolderId = folderId || graph.rootFolderId;
  const check = validateLinkCreation(graph, {
    folderId: targetFolderId,
    targetType,
    targetId,
    approvedCrossBoundary,
  });
  if (!check.ok) {
    const err = new Error(check.error);
    err.code = check.code;
    throw err;
  }
  const existing = graph.links.find(
    (l) => l.folderId === targetFolderId && l.targetType === targetType && l.targetId === targetId
  );
  if (existing) return existing;
  const link = {
    id: genId('lnk'),
    folderId: targetFolderId,
    targetType,
    targetId,
    label: String(label || '').trim(),
    approvedCrossBoundary: Boolean(approvedCrossBoundary),
    createdAt: new Date().toISOString(),
  };
  graph.links.push(link);
  return link;
}

export function createRule(graph, input = {}) {
  const targetFolderId = input.folderId && getFolderById(graph, input.folderId) ? input.folderId : graph.rootFolderId;
  const actionRank = [RULE_ACTIONS.READ, RULE_ACTIONS.DRAFT, RULE_ACTIONS.ACT, RULE_ACTIONS.PUBLISH];
  const rawActions = Array.isArray(input.actions) && input.actions.length
    ? [...new Set(input.actions.filter((a) => Object.values(RULE_ACTIONS).includes(a)))]
    : [Object.values(RULE_ACTIONS).includes(input.action) ? input.action : RULE_ACTIONS.DRAFT];
  const actions = rawActions.length ? rawActions : [RULE_ACTIONS.DRAFT];
  const primaryAction = actions.reduce(
    (best, cur) => (actionRank.indexOf(cur) > actionRank.indexOf(best) ? cur : best),
    actions[0]
  );
  const oversight = input.oversight === OVERSIGHT_MODES.AUTO ? OVERSIGHT_MODES.AUTO : OVERSIGHT_MODES.ASK;
  const now = new Date().toISOString();

  const rawActors = Array.isArray(input.actors) && input.actors.length
    ? input.actors.filter((a) => a && (a.label || a.id))
    : [input.actorRef || { kind: 'assistant', id: 'builtin-assistant', label: 'Assistant' }];
  const actors = rawActors.map((a) => ({
    kind: a.kind || 'app',
    id: String(a.id || a.label || 'assistant'),
    label: String(a.label || a.id || 'Assistant').slice(0, 60),
  }));

  const rawSites = Array.isArray(input.siteRefs) ? input.siteRefs : [];
  const siteRefs = rawSites
    .map((ref) => {
      if (typeof ref === 'string') {
        const d = normalizeSiteDomain(ref);
        return d ? { kind: 'site', id: `dom:${d}`, domain: d, label: d } : null;
      }
      if (ref && ref.kind === 'folder_link' && ref.id) {
        return { kind: 'folder_link', id: String(ref.id), label: String(ref.label || getFolderById(graph, ref.id)?.name || ref.id) };
      }
      if (ref && (ref.domain || ref.label)) {
        const d = normalizeSiteDomain(ref.domain || ref.label);
        return d ? { kind: 'site', id: ref.id || `dom:${d}`, domain: d, label: d } : null;
      }
      return null;
    })
    .filter(Boolean);

  const rule = {
    id: input.id || genId('rul'),
    folderId: targetFolderId,
    actorRef: actors[0],
    actors,
    action: primaryAction,
    actions,
    oversight,
    siteRefs,
    mediaRef: input.mediaRef || null,
    browserRef: input.browserRef || { kind: 'this', id: 'this-browser', label: 'This Browser' },
    scriptId: input.scriptId ? String(input.scriptId) : null,
    preferredLayer: Object.values(ENGINE_LAYERS).includes(input.preferredLayer) ? input.preferredLayer : null,
    preferredKeyId: input.preferredKeyId ? String(input.preferredKeyId) : null,
    expiresAt: input.expiresAt || null,
    paused: Boolean(input.paused),
    lastRunAt: input.lastRunAt || null,
    runCount: Number(input.runCount || 0),
    executionStats: input.executionStats || { l1Runs: 0, l2Runs: 0, l3Runs: 0, totalCostUsd: 0, lastLayer: null, lastError: null, recentRuns: [] },
    createdAt: now,
    updatedAt: now,
  };
  graph.rules.push(rule);
  return rule;
}

/**
 * Type-Aware Slot Projection:
 * Recursively collects all site domains inside a folder (including linked subfolders) with cycle protection.
 */
export function collectSitesInFolder(graph, folderId, visited = new Set()) {
  if (!folderId || visited.has(folderId)) return [];
  visited.add(folderId);
  const domains = new Set();

  for (const it of graph.items) {
    if (it.folderId === folderId && it.type === NODE_TYPES.SITE) {
      const d = normalizeSiteDomain(it.meta?.domain || it.name);
      if (d) domains.add(d);
    }
  }
  for (const sub of graph.folders) {
    if (sub.parentId === folderId) {
      for (const d of collectSitesInFolder(graph, sub.id, visited)) domains.add(d);
    }
  }
  for (const lnk of graph.links) {
    if (lnk.folderId === folderId) {
      if (lnk.targetType === 'folder') {
        for (const d of collectSitesInFolder(graph, lnk.targetId, visited)) domains.add(d);
      } else if (lnk.targetType === 'item') {
        const it = graph.items.find((x) => x.id === lnk.targetId);
        if (it && it.type === NODE_TYPES.SITE) {
          const d = normalizeSiteDomain(it.meta?.domain || it.name);
          if (d) domains.add(d);
        }
      }
    }
  }
  return [...domains];
}

/**
 * Resolves all effective target domains for a Rule (expanding any linked folders live — pass-by-reference!).
 */
export function resolveRuleSites(graph, rule) {
  const domains = new Set();
  for (const ref of rule?.siteRefs || []) {
    if (ref.kind === 'folder_link') {
      for (const d of collectSitesInFolder(graph, ref.id)) domains.add(d);
    } else if (ref.domain) {
      const d = normalizeSiteDomain(ref.domain);
      if (d) domains.add(d);
    }
  }
  return [...domains];
}

/**
 * Backlinks: returns all Folders (via links) and Rules that reference targetId.
 */
export function getBacklinks(graph, targetId) {
  const folderLinks = graph.links.filter((l) => l.targetId === targetId);
  const ruleRefs = graph.rules.filter(
    (r) =>
      (r.siteRefs || []).some((s) => s.id === targetId) ||
      r.mediaRef?.id === targetId ||
      r.preferredKeyId === targetId
  );
  return {
    folderLinks,
    ruleRefs,
    totalCount: folderLinks.length + ruleRefs.length,
  };
}

/**
 * Folder-Scoped Key & Provider Inheritance (.env tree resolution):
 * Walks folderId -> parent -> root and returns the nearest folder's ordered provider chain.
 * If preferredKeyId is supplied (e.g. from "Save for future runs"), promotes that key to #1.
 */
export function resolveProviderChain(graph, folderId, preferredKeyId = null) {
  const startId = folderId || graph.rootFolderId;
  const ancestors = getFolderAncestors(graph, startId);

  let sourceFolder = null;
  let keys = [];

  for (const folder of ancestors) {
    const ownKeys = graph.items
      .filter((it) => it.folderId === folder.id && it.type === NODE_TYPES.KEY && !it.meta?.disabled)
      .sort((a, b) => Number(a.sortOrder ?? 0) - Number(b.sortOrder ?? 0));
    if (ownKeys.length > 0) {
      sourceFolder = folder;
      keys = ownKeys;
      break;
    }
  }

  // Fallback to protected /ai directory when no folder-local AI models are attached
  if (keys.length === 0) {
    const aiDir = getStandardFolder(graph, 'ai');
    if (aiDir && !ancestors.some((a) => a.id === aiDir.id)) {
      const aiKeys = graph.items
        .filter((it) => it.folderId === aiDir.id && it.type === NODE_TYPES.KEY && !it.meta?.disabled)
        .sort((a, b) => Number(a.sortOrder ?? 0) - Number(b.sortOrder ?? 0));
      if (aiKeys.length > 0) {
        sourceFolder = aiDir;
        keys = aiKeys;
      }
    }
  }

  // Also allow an explicit preferredKeyId from anywhere in the ancestor chain or /ai to be promoted to #1
  if (preferredKeyId) {
    const allowedIds = new Set(ancestors.map((f) => f.id));
    const aiDir = getStandardFolder(graph, 'ai');
    if (aiDir) allowedIds.add(aiDir.id);
    const preferred = graph.items.find(
      (it) => it.id === preferredKeyId && it.type === NODE_TYPES.KEY && allowedIds.has(it.folderId) && !it.meta?.disabled
    );
    if (preferred) {
      keys = [preferred, ...keys.filter((k) => k.id !== preferred.id)];
      if (!sourceFolder) sourceFolder = getFolderById(graph, preferred.folderId);
    }
  }

  const providers = keys.map((k, idx) => ({
    id: k.id,
    folderId: k.folderId,
    priority: idx + 1,
    label: k.meta?.label || k.name,
    provider: k.meta?.provider || 'openai',
    apiUrl: k.meta?.apiUrl || '',
    modelId: k.meta?.modelId || '',
    layer: Object.values(ENGINE_LAYERS).includes(k.meta?.layer) ? k.meta.layer : ENGINE_LAYERS.L3,
    requiresKey: k.meta?.requiresKey !== false,
    keyMasked: k.meta?.keyMasked || '',
    hasSecret: Boolean(k.meta?.hasSecret || k.meta?.keyMasked),
  }));

  return {
    folderId: startId,
    sourceFolderId: sourceFolder?.id || null,
    sourceFolderName: sourceFolder?.name || '',
    inherited: Boolean(sourceFolder && sourceFolder.id !== startId),
    providers,
  };
}

/**
 * Computes human-readable action summary for a Permission Sentence.
 */
export function describeRuleAction(action, oversight, actions = null) {
  const labelFor = (a) =>
    a === RULE_ACTIONS.READ
      ? 'Read'
      : a === RULE_ACTIONS.DRAFT
        ? 'Draft'
        : a === RULE_ACTIONS.ACT
          ? 'Click & Automate'
          : 'Schedule & Publish';
  const list = Array.isArray(actions) && actions.length > 0 ? actions : [action];
  const verb = list.length === 1 && list[0] === RULE_ACTIONS.READ ? 'Read only' : list.map(labelFor).join(' + ');
  if (list.length === 1 && list[0] === RULE_ACTIONS.READ) return verb;
  return oversight === OVERSIGHT_MODES.AUTO ? `${verb} (Auto)` : `${verb} (Ask first)`;
}

export function formatRuleSentence(graph, rule) {
  const actorList = Array.isArray(rule.actors) && rule.actors.length > 0 ? rule.actors : [rule.actorRef || { label: 'Assistant' }];
  const actor = actorList.map((a) => a?.label || a?.id || 'Assistant').join(', ');
  const actionText = describeRuleAction(rule.action, rule.oversight, rule.actions);
  const resolvedSites = resolveRuleSites(graph, rule);
  const siteSummary =
    (rule.siteRefs || []).length > 0
      ? rule.siteRefs
          .map((s) => {
            if (s.kind === 'folder_link') {
              const f = getFolderById(graph, s.id);
              const count = collectSitesInFolder(graph, s.id).length;
              return `${f?.name || s.label} (${count} sites)`;
            }
            return s.domain || s.label;
          })
          .join(', ')
      : 'No sites yet';
  const mediaPart = rule.mediaRef?.label ? ` using ${rule.mediaRef.label}` : '';
  const browserPart = rule.browserRef?.label ? ` in ${rule.browserRef.label}` : '';
  const layerPart = rule.preferredLayer ? ` [${rule.preferredLayer}]` : '';
  return {
    text: `${actor} can ${actionText} on ${siteSummary}${mediaPart}${browserPart}${layerPart}`,
    resolvedSites,
    active: isRuleEffectivelyActive(graph, rule),
    expired: isRuleExpired(rule),
  };
}

/**
 * Dynamic Smart Views (Lenses) over the Graph — zero manual linking required.
 */
export function projectView(graph, viewMode = VIEW_MODES.BY_FOLDER) {
  const buckets = new Map();
  const addTo = (key, title, subtitle, rule) => {
    if (!buckets.has(key)) {
      buckets.set(key, { id: key, title, subtitle, rules: [] });
    }
    buckets.get(key).rules.push(rule);
  };

  if (viewMode === VIEW_MODES.BY_FOLDER) {
    for (const f of graph.folders) {
      const fRules = graph.rules.filter((r) => r.folderId === f.id);
      const fItems = graph.items.filter((it) => it.folderId === f.id);
      const fSites = fItems.filter((it) => it.type === NODE_TYPES.SITE);
      const fAi = fItems.filter((it) => it.type === NODE_TYPES.KEY);
      const fLinks = graph.links.filter((l) => l.folderId === f.id);
      const providers = resolveProviderChain(graph, f.id);
      const parts = [];
      if (fRules.length) parts.push(`${fRules.length} rule${fRules.length === 1 ? '' : 's'}`);
      if (fSites.length) parts.push(`${fSites.length} site${fSites.length === 1 ? '' : 's'}`);
      if (fAi.length) parts.push(`${fAi.length} AI model${fAi.length === 1 ? '' : 's'}`);
      if (fLinks.length) parts.push(`${fLinks.length} shortcut${fLinks.length === 1 ? '' : 's'}`);
      buckets.set(f.id, {
        id: f.id,
        folder: f,
        title: f.name,
        subtitle: parts.length ? parts.join(' · ') : 'Empty folder',
        paused: isFolderEffectivelyPaused(graph, f.id),
        shared: Boolean(f.shared),
        providers,
        items: fItems,
        links: fLinks,
        rules: fRules,
      });
    }
    return [...buckets.values()];
  }

  for (const r of graph.rules) {
    if (viewMode === VIEW_MODES.ACTIVE) {
      const active = isRuleEffectivelyActive(graph, r);
      addTo(active ? 'active' : 'paused', active ? 'Active Rules' : 'Paused or Expired', '', r);
    } else if (viewMode === VIEW_MODES.BY_APP) {
      const actors = Array.isArray(r.actors) && r.actors.length ? r.actors : [r.actorRef || { id: 'assistant', label: 'Assistant', kind: 'app' }];
      for (const a of actors) {
        const key = a?.id || a?.label || 'assistant';
        addTo(key, a?.label || 'Assistant', a?.kind || 'app', r);
      }
    } else if (viewMode === VIEW_MODES.BY_BROWSER) {
      const key = r.browserRef?.id || 'this-browser';
      addTo(key, r.browserRef?.label || 'This Browser', 'browser', r);
    } else if (viewMode === VIEW_MODES.BY_SITE) {
      const sites = resolveRuleSites(graph, r);
      if (sites.length === 0) {
        addTo('unassigned', 'No Site Assigned', '', r);
      } else {
        for (const d of sites) addTo(d, d, 'site', r);
      }
    }
  }
  return [...buckets.values()];
}

/**
 * Shared Folder Role Authorization (Meta-Permissions):
 * - owner: can modify rules, folders, keys, sites, members, and approve publish
 * - operator: can run rules & invoke inherited folder keys, CANNOT widen permissions or read raw keys
 * - viewer: strictly read-only
 */
export function canFolderMemberPerform(role, action) {
  const cleanRole = String(role || FOLDER_ROLES.VIEWER).toLowerCase();
  if (cleanRole === FOLDER_ROLES.OWNER || cleanRole === 'admin') return true;
  if (cleanRole === FOLDER_ROLES.OPERATOR) {
    return ['read_folder', 'run_rule', 'use_inherited_key', 'read_log'].includes(action);
  }
  return ['read_folder', 'read_log'].includes(action);
}

/**
 * Built-in Starter Templates (Pass-by-Value Starter Folders).
 */
export const BUILTIN_TEMPLATES = Object.freeze([
  {
    id: 'facebook-video-scheduler',
    name: 'Facebook Video Scheduler',
    tagline: 'Read past weekly schedule on Meta Business Suite, match local videos, and queue drafts with 1-click confirmation.',
    matchDomains: ['business.facebook.com', 'facebook.com'],
    folderName: 'Facebook Scheduling',
    sites: ['business.facebook.com'],
    scriptId: 'meta-business-suite.schedule-video',
    action: RULE_ACTIONS.PUBLISH,
    oversight: OVERSIGHT_MODES.ASK,
    preferredLayer: ENGINE_LAYERS.L2,
    needsMediaFolder: true,
  },
  {
    id: 'youtube-shorts-scheduler',
    name: 'YouTube Shorts Scheduler',
    tagline: 'Upload & schedule Shorts in YouTube Studio from a local video folder with 1-click publish approval.',
    matchDomains: ['studio.youtube.com', 'youtube.com'],
    folderName: 'YouTube Shorts',
    sites: ['studio.youtube.com'],
    scriptId: 'youtube-studio.upload-short',
    action: RULE_ACTIONS.PUBLISH,
    oversight: OVERSIGHT_MODES.ASK,
    preferredLayer: ENGINE_LAYERS.L2,
    needsMediaFolder: true,
  },
  {
    id: 'social-sites-folder',
    name: 'Social Channels Folder',
    tagline: 'Reusable folder of major social studios (Facebook, YouTube, X, TikTok) ready to Link into any Rule.',
    matchDomains: ['x.com', 'tiktok.com', 'instagram.com'],
    folderName: 'Social Channels',
    sites: ['business.facebook.com', 'studio.youtube.com', 'x.com', 'tiktok.com'],
    scriptId: null,
    action: null, // Folder-only pack!
    oversight: OVERSIGHT_MODES.ASK,
    preferredLayer: null,
    needsMediaFolder: false,
  },
  {
    id: 'readonly-research',
    name: 'Read-Only Research',
    tagline: 'Let your AI read and summarize the current site strictly read-only — zero clicks, zero writes.',
    matchDomains: ['*'],
    folderName: 'Research',
    sites: [],
    scriptId: 'social-post.extract-nuance',
    action: RULE_ACTIONS.READ,
    oversight: OVERSIGHT_MODES.AUTO,
    preferredLayer: ENGINE_LAYERS.L2,
    needsMediaFolder: false,
  },
  {
    id: 'client-project-starter',
    name: 'Client Shared Folder',
    tagline: 'Isolated Shared Folder template for agencies: Owner approves publishing, Operators can draft safely.',
    matchDomains: ['*'],
    folderName: 'Client Project',
    shared: true,
    sites: ['business.facebook.com'],
    scriptId: 'meta-business-suite.schedule-video',
    action: RULE_ACTIONS.DRAFT,
    oversight: OVERSIGHT_MODES.ASK,
    preferredLayer: ENGINE_LAYERS.L2,
    needsMediaFolder: true,
  },
]);

export function getTemplatesForDomain(activeDomain = '') {
  const clean = normalizeSiteDomain(activeDomain);
  const scored = BUILTIN_TEMPLATES.map((tpl) => {
    const exact = clean && tpl.matchDomains.some((m) => m !== '*' && (clean === m || clean.endsWith(`.${m}`)));
    return { ...tpl, recommended: Boolean(exact) };
  });
  return scored.sort((a, b) => Number(b.recommended) - Number(a.recommended));
}

/**
 * Clones a Template (Pass-by-Value) into the graph as a real Folder + Site Items + Rule.
 */
export function applyTemplate(graph, templateId, { activeDomain = '', parentFolderId = null, mediaLabel = '' } = {}) {
  const tpl = BUILTIN_TEMPLATES.find((t) => t.id === templateId);
  if (!tpl) throw new Error(`Unknown template: ${templateId}`);

  const defaultParent =
    parentFolderId ||
    (!tpl.action && getStandardFolder(graph, 'sites')?.id) ||
    getStandardFolder(graph, 'projects')?.id ||
    graph.rootFolderId;

  const folder = createFolder(graph, {
    parentId: defaultParent,
    name: tpl.folderName,
    shared: Boolean(tpl.shared),
  });

  const cleanActive = normalizeSiteDomain(activeDomain);
  const targetDomains = tpl.sites.length > 0 ? tpl.sites : cleanActive ? [cleanActive] : [];
  const siteItems = targetDomains.map((d) =>
    createItem(graph, {
      folderId: folder.id,
      type: NODE_TYPES.SITE,
      name: d,
      meta: { domain: d, level: tpl.oversight === OVERSIGHT_MODES.AUTO ? 'autonomous' : 'confirm' },
    })
  );

  let mediaItem = null;
  if (tpl.needsMediaFolder) {
    mediaItem = createItem(graph, {
      folderId: folder.id,
      type: NODE_TYPES.MEDIA_FOLDER,
      name: mediaLabel || 'Choose Video Folder',
      meta: { label: mediaLabel || 'Choose Video Folder', sourceType: 'picker', configured: Boolean(mediaLabel) },
    });
  }

  let scriptItem = null;
  if (tpl.scriptId) {
    scriptItem = createItem(graph, {
      folderId: folder.id,
      type: NODE_TYPES.SCRIPT,
      name: tpl.scriptId,
      meta: { scriptId: tpl.scriptId },
    });
  }

  let rule = null;
  if (tpl.action) {
    rule = createRule(graph, {
      folderId: folder.id,
      actorRef: { kind: 'assistant', id: 'builtin-assistant', label: 'Assistant' },
      action: tpl.action,
      oversight: tpl.oversight,
      siteRefs: siteItems.map((s) => ({ kind: 'site', id: s.id, domain: s.meta.domain, label: s.meta.domain })),
      mediaRef: mediaItem ? { kind: 'item', id: mediaItem.id, label: mediaItem.name } : null,
      browserRef: { kind: 'this', id: 'this-browser', label: 'This Browser' },
      scriptId: tpl.scriptId,
      preferredLayer: tpl.preferredLayer,
    });
  }

  return { folder, siteItems, mediaItem, scriptItem, rule, template: tpl };
}

/**
 * Non-destructive migration helper: ensures existing v2.5 site policies appear as site items in /sites (or root if flat).
 */
export function syncLegacyPoliciesIntoGraph(graph, policies = []) {
  const existingDomains = new Set(
    graph.items.filter((it) => it.type === NODE_TYPES.SITE).map((it) => normalizeSiteDomain(it.meta?.domain || it.name))
  );
  const targetFolderId = getStandardFolder(graph, 'sites')?.id || graph.rootFolderId;
  for (const p of policies) {
    const domain = normalizeSiteDomain(p?.domain || '');
    if (!domain || existingDomains.has(domain)) continue;
    createItem(graph, {
      folderId: targetFolderId,
      type: NODE_TYPES.SITE,
      name: domain,
      meta: { domain, level: p.level || 'confirm', enabled: p.enabled !== false },
    });
    existingDomains.add(domain);
  }
  return graph;
}

/**
 * Layer-1 ($0) Deterministic Graph Organization Audit — detects chaos before it spreads.
 */
export function auditGraphOrganization(graph, nowMs = Date.now()) {
  const issues = [];
  if (!graph || !Array.isArray(graph.folders)) return { issues, clean: true };

  // 1. Missing standard Linux-style directories
  for (const spec of STANDARD_FOLDERS) {
    if (!getStandardFolder(graph, spec.slug)) {
      issues.push({ code: 'MISSING_STANDARD_DIR', severity: 'info', slug: spec.slug, message: `Missing standard /${spec.slug} directory` });
    }
  }

  // 2. Loose items sitting directly in Root instead of /sites or /ai
  for (const it of graph.items || []) {
    if (it.folderId === graph.rootFolderId && it.type === NODE_TYPES.SITE) {
      issues.push({ code: 'MISPLACED_SITE', severity: 'warn', itemId: it.id, message: `Site "${it.meta?.domain || it.name}" at Root belongs in /sites` });
    }
    if (it.folderId === graph.rootFolderId && it.type === NODE_TYPES.KEY) {
      issues.push({ code: 'MISPLACED_AI_MODEL', severity: 'warn', itemId: it.id, message: `AI Model "${it.meta?.label || it.name}" at Root belongs in /ai` });
    }
  }

  // 3. Loose rules sitting directly in Root instead of /projects
  for (const r of graph.rules || []) {
    if (r.folderId === graph.rootFolderId) {
      issues.push({ code: 'MISPLACED_RULE', severity: 'warn', ruleId: r.id, message: `Rule "${r.id}" at Root belongs in /projects` });
    }
    if (isRuleExpired(r, nowMs) && !r.paused) {
      issues.push({ code: 'EXPIRED_RULE', severity: 'warn', ruleId: r.id, message: `Rule "${r.id}" has expired and should be paused` });
    }
  }

  // 4. Duplicate site domains inside the same folder
  const seenSites = new Set();
  for (const it of graph.items || []) {
    if (it.type !== NODE_TYPES.SITE) continue;
    const key = `${it.folderId}::${normalizeSiteDomain(it.meta?.domain || it.name)}`;
    if (seenSites.has(key)) {
      issues.push({ code: 'DUPLICATE_SITE', severity: 'warn', itemId: it.id, message: `Duplicate site "${it.meta?.domain || it.name}" in folder` });
    } else {
      seenSites.add(key);
    }
  }

  // 5. Empty non-system user folders (0 children, 0 items, 0 rules, 0 links, 0 members)
  for (const f of graph.folders || []) {
    if (isSystemFolder(f) || f.shared || (f.members && f.members.length > 0)) continue;
    const hasChild = graph.folders.some((c) => c.parentId === f.id);
    const hasItems = (graph.items || []).some((it) => it.folderId === f.id);
    const hasRules = (graph.rules || []).some((r) => r.folderId === f.id);
    const hasLinks = (graph.links || []).some((l) => l.folderId === f.id || l.targetId === f.id);
    if (!hasChild && !hasItems && !hasRules && !hasLinks) {
      issues.push({ code: 'EMPTY_FOLDER', severity: 'info', folderId: f.id, message: `Empty folder "${f.name}" has no rules or sites` });
    }
  }

  return { issues, clean: issues.length === 0 };
}

/**
 * Layer-1 ($0) Deterministic Auto-Organizer — enforces Linux-style folder hygiene safely (never deletes user folders unless pruneEmpty=true).
 */
export function autoOrganizeGraph(graph, { pruneEmpty = false, nowMs = Date.now() } = {}) {
  ensureStandardTree(graph);
  const actions = [];
  const sitesDir = getStandardFolder(graph, 'sites');
  const aiDir = getStandardFolder(graph, 'ai');
  const projectsDir = getStandardFolder(graph, 'projects');

  // 1. File loose root sites -> /sites, loose root AI models -> /ai
  for (const it of graph.items || []) {
    if (it.folderId === graph.rootFolderId && it.type === NODE_TYPES.SITE && sitesDir) {
      it.folderId = sitesDir.id;
      actions.push(`Moved site ${it.meta?.domain || it.name} -> /sites`);
    } else if (it.folderId === graph.rootFolderId && it.type === NODE_TYPES.KEY && aiDir) {
      it.folderId = aiDir.id;
      actions.push(`Moved AI model ${it.meta?.label || it.name} -> /ai`);
    }
  }

  // 2. File loose root rules -> /projects and pause expired rules
  for (const r of graph.rules || []) {
    if (r.folderId === graph.rootFolderId && projectsDir) {
      r.folderId = projectsDir.id;
      actions.push(`Moved rule ${r.id} -> /projects`);
    }
    if (isRuleExpired(r, nowMs) && !r.paused) {
      r.paused = true;
      actions.push(`Paused expired rule ${r.id}`);
    }
  }

  // 3. Deduplicate identical sites in the same folder
  const seenSites = new Set();
  const dedupedItems = [];
  for (const it of graph.items || []) {
    if (it.type === NODE_TYPES.SITE) {
      const key = `${it.folderId}::${normalizeSiteDomain(it.meta?.domain || it.name)}`;
      if (seenSites.has(key)) {
        actions.push(`Removed duplicate site ${it.meta?.domain || it.name}`);
        continue;
      }
      seenSites.add(key);
    }
    dedupedItems.push(it);
  }
  graph.items = dedupedItems;

  // 4. Optional empty-folder prune (never touches system or shared folders)
  if (pruneEmpty) {
    const audit = auditGraphOrganization(graph, nowMs);
    const emptyIds = new Set(audit.issues.filter((i) => i.code === 'EMPTY_FOLDER').map((i) => i.folderId));
    if (emptyIds.size) {
      graph.folders = graph.folders.filter((f) => {
        if (emptyIds.has(f.id) && !isSystemFolder(f)) {
          actions.push(`Removed empty folder "${f.name}"`);
          return false;
        }
        return true;
      });
    }
  }

  return {
    ok: true,
    fixedCount: actions.length,
    actions,
    auditAfter: auditGraphOrganization(graph, nowMs),
  };
}
