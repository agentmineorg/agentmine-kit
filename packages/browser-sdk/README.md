# @agentmine/browser-sdk

> Zero-dependency Layer-1 ($0) Browser Bridge SDK: canonical default-deny domain safety policy, declarative recipe validation, and unified Cloud Relay browser discovery/RPC client.

- **Layer:** `L1 ($0 tokens)` · **Zero external runtime dependencies**
- **Source:** 1 file(s), 396 LOC · **Tests:** 2 test suite(s), 128 LOC
- **Entry:** `./src/index.mjs`

## Quick Start (Runnable Example)

Run directly from this package directory:

```bash
node packages/browser-sdk/examples/basic.mjs
```

```js
import {
  evaluateDomainPolicy,
  isActionBlocked,
  requiresConfirmation,
  validateRecipe,
} from '@agentmine/browser-sdk';

const allowlist = {
  'x.com': { enabled: true, level: 'autonomous' },
};

const policyX = evaluateDomainPolicy('https://x.com/i/bookmarks', allowlist);
const policyStripe = evaluateDomainPolicy('https://checkout.stripe.com/pay/cs_123', allowlist);
const publishGate = requiresConfirmation({
  domainPolicy: policyX.level,
  action: 'click',
  targetLabel: 'Post Now',
});
const recipeCheck = validateRecipe(
  {
    id: 'read_bookmarks',
    startUrl: 'https://x.com/i/bookmarks',
    steps: [{ action: 'wait_for', targetLabel: 'Bookmarks' }, { action: 'scroll', value: '500' }],
  },
  { allowlistMap: allowlist }
);

console.log({
  xAllowed: policyX.allowed,
  stripeBlocked: !policyStripe.allowed,
  payActionBlocked: isActionBlocked({ action: 'click', targetLabel: 'Pay Now' }).blocked,
  publishRequiresConfirm: publishGate.confirm,
  recipeValid: recipeCheck.valid,
});
```

## Exported API (14)

| Export | Type |
|---|---|
| `ALLOWED_ACT_TYPES` | array constant |
| `BLOCKED_ACTION_TEXT_RE` | RegExp |
| `BLOCKED_HOSTS` | array constant |
| `BLOCKED_URL_PATHS` | array constant |
| `CONFIRM_ACTION_TEXT_RE` | RegExp |
| `RISK_LEVELS` | object constant |
| `createBridgeClient` | function |
| `evaluateDomainPolicy` | function |
| `isActionBlocked` | function |
| `isOriginBlocked` | function |
| `normalizeDomainKey` | function |
| `parseUrlSafe` | function |
| `requiresConfirmation` | function |
| `validateRecipe` | function |

## Testing

```bash
node --test packages/browser-sdk/test/*.test.mjs
```
