# @agentmine/server-kit

> Zero-dependency Layer-1 ($0) Node HTTP primitives: SSR am_ui pre-paint, SHA-256 asset cache-busting, HTTP 206 Range streaming, SSE event bus, SWR cache, rate limiter, and /llms.txt + /SKILL.md builders.

- **Layer:** `L1 ($0 tokens)` · **Zero external runtime dependencies**
- **Source:** 1 file(s), 419 LOC · **Tests:** 2 test suite(s), 135 LOC
- **Entry:** `./src/index.mjs`

## Quick Start (Runnable Example)

Run directly from this package directory:

```bash
node packages/server-kit/examples/basic.mjs
```

```js
import {
  parseUiCookie,
  renderVersionedHtmlString,
  createSwrCache,
  createRateLimiter,
  buildLlmsTxt,
} from '@agentmine/server-kit';

const ui = parseUiCookie('am_ui=light%7Cgoogle%7Cleft');
const html = renderVersionedHtmlString(
  '<html data-skin="x" data-theme="dark" data-hand="right"><body>Hi</body></html>',
  { cookieHeader: 'am_ui=light%7Cgoogle%7Cleft' }
);

const cache = createSwrCache({ ttlMs: 10_000 });
const val = await cache.get('stats', async () => ({ users: 42 }));
const rl = createRateLimiter({ limit: 5, windowMs: 60_000 });
const llms = buildLlmsTxt({
  name: 'Demo API',
  description: 'Zero-dependency HTTP server',
  routes: [{ method: 'GET', path: '/api/health', summary: 'Health check' }],
});

console.log({
  parsedUi: ui,
  ssrInjectedTheme: html.includes('data-theme="light"'),
  cachedValue: val,
  rateLimitAllowed: rl.check('ip:127.0.0.1').allowed,
  llmsLines: llms.split('\n').length,
});
```

## Exported API (16)

| Export | Type |
|---|---|
| `MIME_TYPES` | object constant |
| `buildLlmsTxt` | function |
| `buildSkillMarkdown` | function |
| `createRateLimiter` | function |
| `createSseEventBus` | function |
| `createSwrCache` | function |
| `hashFileShort` | function |
| `parseUiCookie` | function |
| `readJson` | function |
| `renderVersionedHtmlString` | function |
| `resolveSafeSubpath` | function |
| `sendJson` | function |
| `serveKitAsset` | function |
| `serveMediaWithRange` | function |
| `serveStaticFile` | function |
| `serveVersionedHtml` | function |

## Testing

```bash
node --test packages/server-kit/test/*.test.mjs
```
