import test from 'node:test';
import assert from 'node:assert/strict';
import { createFrictionEngine } from '../src/index.mjs';

test('createFrictionEngine auto-promotes 4-click workflows to 1-tap shortcuts and tracks UI defect/admin reports', () => {
  const engine = createFrictionEngine();

  const f1 = engine.recordSignal({
    type: 'multi_click_friction',
    tab: 'playground',
    sub: 'security',
    label: 'Security Lab',
    clickCount: 4,
    clickPath: ['Catalog', 'Playground', 'Charts', 'Security'],
    viewport: '390x844',
  });
  assert.ok(f1.proposal);
  assert.equal(f1.proposal.actionType, 'pin_shortcut');

  // Applying shortcut pins it immediately
  const applied = engine.applyProposal(f1.proposal.id);
  assert.equal(applied.status, 'applied');
  assert.equal(engine.list().pinnedShortcuts.length, 1);
  assert.equal(engine.list().pinnedShortcuts[0].tab, 'playground');

  // Admin friction report creates an MCP-readable agent_fix proposal
  const f2 = engine.recordSignal({
    type: 'user_feedback',
    tab: 'catalog',
    detail: 'Cards should use aligned key-value grid instead of pills',
    viewport: '390x844',
  });
  assert.equal(f2.proposal.actionType, 'agent_fix');
  assert.equal(engine.list({ status: 'open' }).proposals.length, 1);
});
