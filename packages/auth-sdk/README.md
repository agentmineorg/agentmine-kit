# @agentmine/auth-sdk

> Zero-dependency Layer-1 ($0) AgentMine SSO, isolated QA-bot auth, RBAC, domain policy, and closed-vocabulary connection mode SDK for Node and Edge Workers.

- **Layer:** `L1 ($0 tokens)` · **Zero external runtime dependencies**
- **Source:** 2 file(s), 795 LOC · **Tests:** 2 test suite(s), 221 LOC
- **Entry:** `./src/index.mjs`

## Quick Start (Runnable Example)

Run directly from this package directory:

```bash
node packages/auth-sdk/examples/basic.mjs
```

```js
import {
  authorizeAction,
  assertNotSelfApproval,
  createConnectionModeMachine,
  generateSessionToken,
  pkceChallengeS256,
  CAPABILITIES,
  ROLES,
} from '@agentmine/auth-sdk';

const token = generateSessionToken();
const challenge = await pkceChallengeS256('sample-verifier-1234567890');
const perm = authorizeAction({
  principal: { id: 'u1', name: 'Operator', role: ROLES.OPERATOR },
  capability: CAPABILITIES.BULK_MUTATE,
});

assertNotSelfApproval({ authorActor: 'alice@agentmine.org', reviewerActor: 'bob@agentmine.org' });

const mode = createConnectionModeMachine();
mode.signIn({ id: 'u1', email: 'founder@agentmine.org', name: 'Founder' }, [{ id: 'ws_1', name: 'Main' }]);
const localState = mode.switchToLocal();
const cloudState = mode.switchToCloud();

console.log({
  maskedToken: token.masked,
  pkceChallengeLen: challenge.length,
  operatorCanBulkMutate: perm.allowed,
  switchedLocalThenCloud: [localState.modeLabel, cloudState.modeLabel],
});
```

## Exported API (34)

| Export | Type |
|---|---|
| `CAPABILITIES` | object constant |
| `CLOSED_VOCABULARY` | object constant |
| `CONNECTION_MODES` | object constant |
| `DEFAULT_AUTH_ORIGIN` | string |
| `DEFAULT_OWNER_ID` | string |
| `QA_COOKIE_NAME` | string |
| `QA_OWNER_ID` | string |
| `ROLES` | object constant |
| `ROLE_CAPABILITIES` | object constant |
| `SESSION_COOKIE_NAME` | string |
| `SESSION_TTL_SEC` | number |
| `SITE_SESSION_COOKIE_NAME` | string |
| `assertNotSelfApproval` | function |
| `authorizeAction` | function |
| `base64UrlEncode` | function |
| `buildCorsHeaders` | function |
| `buildSessionCookie` | function |
| `createConnectionModeMachine` | function |
| `createPrincipalResolver` | function |
| `createSiteAuthStore` | function |
| `extractSessionToken` | function |
| `generateSessionToken` | function |
| `getEffectiveCapabilities` | function |
| `isDomainAllowedForPrincipal` | function |
| `isLocalHostHeader` | function |
| `isTrustedOrigin` | function |
| `normalizeEmail` | function |
| `normalizePrincipal` | function |
| `parseCookies` | function |
| `pkceChallengeS256` | function |
| `randomHex` | function |
| `sanitizeRedirectUrl` | function |
| `sha256Hex` | function |
| `timingSafeEqualStr` | function |

## Testing

```bash
node --test packages/auth-sdk/test/*.test.mjs
```
