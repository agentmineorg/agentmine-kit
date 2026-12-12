# @agentmine/worker-kit

> Zero-dependency Cloudflare Worker & Edge Layer-1 ($0) kit: micro-router, Edge Cache SWR wrapper, KV/memory rate limiter, stateless zero-secret OAuth redirect relay, WebCrypto HKDF AES-GCM KV vault, and dual-mode D1/memory helper.

- **Layer:** `L1 ($0 tokens)` · **Zero external runtime dependencies**
- **Source:** 1 file(s), 329 LOC · **Tests:** 2 test suite(s), 137 LOC
- **Entry:** `./src/index.mjs`

## Quick Start (Runnable Example)

Run directly from this package directory:

```bash
node packages/worker-kit/examples/basic.mjs
```

```js
import {
  createEdgeRouter,
  createEdgeCryptoVault,
  jsonResponse,
} from '@agentmine/worker-kit';

const router = createEdgeRouter();
router.get('/api/hello/:name', ({ params }) => jsonResponse({ hello: params.name }));

const resp = await router.handle(new Request('https://edge.agentmine.org/api/hello/world'));
const body = await resp.json();

const vault = createEdgeCryptoVault({ masterSecret: 'demo-edge-master-secret-32-chars!!' });
const encrypted = await vault.encrypt('edge-api-token-value', { aad: 'tenant:demo' });
const decrypted = await vault.decrypt(encrypted, { expectedAad: 'tenant:demo' });

console.log({
  status: resp.status,
  body,
  vaultVersion: encrypted.v,
  decryptedMatches: decrypted === 'edge-api-token-value',
});
```

## Exported API (8)

| Export | Type |
|---|---|
| `createEdgeCryptoVault` | function |
| `createEdgeRateLimiter` | function |
| `createEdgeRouter` | function |
| `encodeOAuthRelayState` | function |
| `jsonResponse` | function |
| `readRequestJson` | function |
| `resolveOAuthRelayRedirect` | function |
| `withEdgeCache` | function |

## Testing

```bash
node --test packages/worker-kit/test/*.test.mjs
```
