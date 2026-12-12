import {
  parseUiCookie,
  renderVersionedHtmlString,
  createSwrCache,
  createRateLimiter,
  buildLlmsTxt,
} from '../src/index.mjs';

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
