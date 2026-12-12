import {
  DecisionLadder,
  CausalAuditLedger,
  AutonomyModeController,
  sanitizeUiPatch,
} from '../src/index.mjs';

const ladder = new DecisionLadder({ dailyL3BudgetUsd: 1.0 });
const outcome = ladder.runL1('route_support_ticket', () => ({ queue: 'billing' }));

const ledger = new CausalAuditLedger();
const entry = ledger.record({
  title: 'Top bar overlapped status banner on 390x844',
  category: 'qa',
  finding: 'Top bar overlapped status banner on 390x844',
  fix: 'Synced --ui-topbar-h via ResizeObserver',
  causalLink: 'commit:43b3c08',
});

const autonomy = new AutonomyModeController({ initialMode: 'approval' });
const safePatch = sanitizeUiPatch({ theme: 'light', skin: 'x', hand: 'right' });
let unsafeBlocked = false;
try {
  sanitizeUiPatch({ script: '<script>alert(1)</script>' });
} catch {
  unsafeBlocked = true;
}

console.log({
  layerUsed: outcome.layer,
  auditEntries: ledger.list().length,
  recordedId: entry.id,
  autonomyMode: autonomy.mode,
  sanitizedKeys: Object.keys(safePatch),
  unsafeBlocked,
});
