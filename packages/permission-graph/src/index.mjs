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

export function createEmptyGraph(rootName = 'Personal') {
  const now = new Date().toISOString();
  return {
    version: 3,
    rootFolderId: 'fld_root',
    globalPaused: false,
    folders: [
      {
        id: 'fld_root',
        parentId: null,
        name: String(rootName || 'Personal'),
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
}

export function ensureGraph(input, rootName = 'Personal') {
  if (!input || typeof input !== 'object' || !Array.isArray(input.folders)) {
    return createEmptyGraph(rootName);
  }
  const graph = {
    version: 3,
    rootFolderId: input.rootFolderId || 'fld_root',
    globalPaused: Boolean(input.globalPaused),
    folders: Array.isArray(input.folders) ? input.folders.map((f) => ({ ...f, members: Array.isArray(f.members) ? [...f.members] : [] })) : [],
    items: Array.isArray(input.items) ? input.items.map((it) => ({ ...it, meta: { ...(it.meta || {}) } })) : [],
    links: Array.isArray(input.links) ? input.links.map((l) => ({ ...l })) : [],
    rules: Array.isArray(input.rules) ? input.rules.map((r) => ({ ...r, siteRefs: Array.isArray(r.siteRefs) ? r.siteRefs.map((s) => ({ ...s })) : [] })) : [],
  };
  if (!graph.folders.some((f) => f.id === graph.rootFolderId)) {
    const now = new Date().toISOString();
    graph.folders.unshift({
      id: graph.rootFolderId,
      parentId: null,
      name: String(rootName || 'Personal'),
      shared: false,
      paused: false,
      defaultBrowserId: '',
      defaultTtlHours: null,
      members: [],
      createdAt: now,
      updatedAt: now,
    });
  }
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
  const action = Object.values(RULE_ACTIONS).includes(input.action) ? input.action : RULE_ACTIONS.DRAFT;
  const oversight = input.oversight === OVERSIGHT_MODES.AUTO ? OVERSIGHT_MODES.AUTO : OVERSIGHT_MODES.ASK;
  const now = new Date().toISOString();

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
    actorRef: input.actorRef || { kind: 'assistant', id: 'builtin-assistant', label: 'Assistant' },
    action,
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

  // Also allow an explicit preferredKeyId from anywhere in the ancestor chain to be promoted to #1
  if (preferredKeyId) {
    const ancestorIds = new Set(ancestors.map((f) => f.id));
    const preferred = graph.items.find(
      (it) => it.id === preferredKeyId && it.type === NODE_TYPES.KEY && ancestorIds.has(it.folderId) && !it.meta?.disabled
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
export function describeRuleAction(action, oversight) {
  const verb =
    action === RULE_ACTIONS.READ
      ? 'Read only'
      : action === RULE_ACTIONS.DRAFT
        ? 'Draft'
        : action === RULE_ACTIONS.ACT
          ? 'Click & Automate'
          : 'Schedule & Publish';
  if (action === RULE_ACTIONS.READ) return verb;
  return oversight === OVERSIGHT_MODES.AUTO ? `${verb} · Auto` : `${verb} · Ask first`;
}

export function formatRuleSentence(graph, rule) {
  const actor = rule.actorRef?.label || 'Assistant';
  const actionText = describeRuleAction(rule.action, rule.oversight);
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
      const fLinks = graph.links.filter((l) => l.folderId === f.id);
      const providers = resolveProviderChain(graph, f.id);
      buckets.set(f.id, {
        id: f.id,
        folder: f,
        title: f.name,
        subtitle: `${fRules.length} rule${fRules.length === 1 ? '' : 's'} · ${fItems.length} item${fItems.length === 1 ? '' : 's'} · ${fLinks.length} link${fLinks.length === 1 ? '' : 's'}`,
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
      const key = r.actorRef?.id || r.actorRef?.label || 'assistant';
      addTo(key, r.actorRef?.label || 'Assistant', r.actorRef?.kind || 'app', r);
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

  const folder = createFolder(graph, {
    parentId: parentFolderId || graph.rootFolderId,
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
 * Non-destructive migration helper: ensures existing v2.5 site policies appear as site items in root folder.
 */
export function syncLegacyPoliciesIntoGraph(graph, policies = []) {
  const existingDomains = new Set(
    graph.items.filter((it) => it.type === NODE_TYPES.SITE).map((it) => normalizeSiteDomain(it.meta?.domain || it.name))
  );
  for (const p of policies) {
    const domain = normalizeSiteDomain(p?.domain || '');
    if (!domain || existingDomains.has(domain)) continue;
    createItem(graph, {
      folderId: graph.rootFolderId,
      type: NODE_TYPES.SITE,
      name: domain,
      meta: { domain, level: p.level || 'confirm', enabled: p.enabled !== false },
    });
    existingDomains.add(domain);
  }
  return graph;
}
