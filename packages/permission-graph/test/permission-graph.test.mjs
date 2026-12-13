import assert from 'node:assert/strict';
import test from 'node:test';
import {
  NODE_TYPES,
  OVERSIGHT_MODES,
  RULE_ACTIONS,
  VIEW_MODES,
  applyTemplate,
  createEmptyGraph,
  createFolder,
  createItem,
  createLink,
  createRule,
  getBacklinks,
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
