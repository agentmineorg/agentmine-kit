import assert from 'node:assert/strict';
import test from 'node:test';
import {
  NODE_TYPES,
  OVERSIGHT_MODES,
  RULE_ACTIONS,
  STANDARD_FOLDERS,
  VIEW_MODES,
  applyTemplate,
  auditGraphOrganization,
  autoOrganizeGraph,
  createEmptyGraph,
  createFolder,
  createItem,
  createLink,
  createRule,
  ensureStandardTree,
  formatRuleSentence,
  getBacklinks,
  getStandardFolder,
  isSystemFolder,
  projectView,
  resolveProviderChain,
  resolveRuleSites,
} from '../src/index.mjs';

test('@agentmine/permission-graph: Folders, DAG links, key inheritance, and Smart Views', () => {
  const g = createEmptyGraph('Personal');
  const social = createFolder(g, { name: 'Social Sites' });
  createItem(g, { folderId: social.id, type: NODE_TYPES.SITE, name: 'business.facebook.com', meta: { domain: 'business.facebook.com' } });
  createItem(g, { folderId: social.id, type: NODE_TYPES.SITE, name: 'x.com', meta: { domain: 'x.com' } });

  const project = createFolder(g, { name: 'Weekly Content' });
  createLink(g, { folderId: project.id, targetType: 'folder', targetId: social.id });

  // Cycle rejected
  assert.throws(() => createLink(g, { folderId: social.id, targetType: 'folder', targetId: project.id }), /circular|cycle/i);

  // Backlinks
  const bl = getBacklinks(g, social.id);
  assert.equal(bl.totalCount, 1);

  // Key inheritance (root -> child)
  createItem(g, {
    folderId: g.rootFolderId,
    type: NODE_TYPES.KEY,
    name: 'Root Decisions',
    sortOrder: 0,
    meta: { provider: 'gemini_decisions', layer: 'L2', modelId: 'decisions-v1' },
  });
  const chain = resolveProviderChain(g, project.id);
  assert.equal(chain.inherited, true);
  assert.equal(chain.providers.length, 1);
  assert.equal(chain.providers[0].layer, 'L2');

  // Rule + Smart View projection
  const rule = createRule(g, {
    folderId: project.id,
    actorRef: { kind: 'assistant', id: 'assistant', label: 'Assistant' },
    action: RULE_ACTIONS.DRAFT,
    oversight: OVERSIGHT_MODES.ASK,
    siteRefs: [{ kind: 'folder_link', id: social.id, label: 'Social Sites' }],
  });
  assert.deepEqual(resolveRuleSites(g, rule).sort(), ['business.facebook.com', 'x.com']);
  const bySite = projectView(g, VIEW_MODES.BY_SITE);
  assert.equal(bySite.length, 2);

  // Template application
  const applied = applyTemplate(g, 'facebook-video-scheduler', { activeDomain: 'business.facebook.com' });
  assert.ok(applied.folder?.id);
});

test('@agentmine/permission-graph: Linux-style standard tree, /ai inheritance, multi-action/actor rules, & Layer-1 Auto-Organizer', () => {
  const g = createEmptyGraph('Root', { standardTree: true });
  assert.equal(STANDARD_FOLDERS.length, 4);
  const projects = getStandardFolder(g, 'projects');
  const sites = getStandardFolder(g, 'sites');
  const ai = getStandardFolder(g, 'ai');
  assert.ok(projects && sites && ai);
  assert.equal(isSystemFolder(projects), true);
  assert.equal(isSystemFolder(ai), true);

  // Add AI model under /ai -> automatically inherited by nested /projects/weekly
  createItem(g, {
    folderId: ai.id,
    type: NODE_TYPES.KEY,
    name: 'Gemini 4 Neon',
    meta: { provider: 'gemini', modelId: 'gemini-4-neon', layer: 'L3' },
  });
  const weekly = createFolder(g, { parentId: projects.id, name: 'Weekly Content' });
  assert.equal(isSystemFolder(weekly), false);
  const chain = resolveProviderChain(g, weekly.id);
  assert.equal(chain.providers.length, 1);
  assert.equal(chain.providers[0].modelId, 'gemini-4-neon');
  assert.equal(chain.inherited, true);

  // Multi-actor + multi-action rule
  const multiRule = createRule(g, {
    folderId: weekly.id,
    actors: [
      { kind: 'assistant', id: 'assistant', label: 'Assistant' },
      { kind: 'app', id: 'claude', label: 'Claude' },
    ],
    actions: [RULE_ACTIONS.READ, RULE_ACTIONS.DRAFT, RULE_ACTIONS.PUBLISH],
    oversight: OVERSIGHT_MODES.ASK,
    siteRefs: ['business.facebook.com', 'studio.youtube.com'],
  });
  assert.equal(multiRule.action, RULE_ACTIONS.PUBLISH);
  assert.equal(multiRule.actors.length, 2);
  const sentence = formatRuleSentence(g, multiRule);
  assert.match(sentence.text, /Assistant, Claude can Read \+ Draft \+ Schedule & Publish \(Ask first\)/);

  // Deliberately create disorder at Root + duplicate site + expired rule
  createItem(g, { folderId: g.rootFolderId, type: NODE_TYPES.SITE, name: 'x.com', meta: { domain: 'x.com' } });
  createItem(g, { folderId: sites.id, type: NODE_TYPES.SITE, name: 'x.com', meta: { domain: 'x.com' } });
  createRule(g, {
    folderId: g.rootFolderId,
    action: RULE_ACTIONS.READ,
    siteRefs: ['x.com'],
    expiresAt: new Date(Date.now() - 60_000).toISOString(),
  });
  createFolder(g, { parentId: projects.id, name: 'Empty Junk' });

  const auditBefore = auditGraphOrganization(g);
  assert.equal(auditBefore.clean, false);
  assert.ok(auditBefore.issues.some((i) => i.code === 'MISPLACED_SITE'));
  assert.ok(auditBefore.issues.some((i) => i.code === 'MISPLACED_RULE'));
  assert.ok(auditBefore.issues.some((i) => i.code === 'EXPIRED_RULE'));
  assert.ok(auditBefore.issues.some((i) => i.code === 'EMPTY_FOLDER'));

  const res = autoOrganizeGraph(g, { pruneEmpty: true });
  assert.ok(res.fixedCount >= 4);
  assert.equal(res.auditAfter.clean, true);
  // Idempotent standard tree check
  ensureStandardTree(g);
  assert.equal(g.folders.filter((f) => f.system).length, 5); // root + 4 standard dirs
});
