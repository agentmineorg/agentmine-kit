import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createEdgeCryptoVault,
  createEdgeRateLimiter,
  createEdgeRouter,
  encodeOAuthRelayState,
  jsonResponse,
  resolveOAuthRelayRedirect,
  withEdgeCache,
} from '../src/index.mjs';

test('worker-kit router, edge cache SWR, and rate limiter work with Web Standard Request/Response', async () => {
  const router = createEdgeRouter({ corsHeaders: { 'Access-Control-Allow-Origin': '*' } });
  router.get('/api/items/:id', ({ params }) => jsonResponse({ ok: true, id: params.id }));

  const res = await router.handle(new Request('https://api.agentmine.org/api/items/cap_42'));
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('Access-Control-Allow-Origin'), '*');
  const data = await res.json();
  assert.equal(data.id, 'cap_42');

  // Edge cache SWR
  const cacheStore = new Map();
  const fakeCache = {
    async match(req) { return cacheStore.get(req.url) || null; },
    async put(req, resp) { cacheStore.set(req.url, resp); },
  };
  let hits = 0;
  const req = new Request('https://civic.agentmine.org/api/summary');
  await withEdgeCache(req, {}, { cache: fakeCache, ttlSec: 60 }, async () => {
    hits += 1;
    return jsonResponse({ count: 99 });
  });
  await withEdgeCache(req, {}, { cache: fakeCache, ttlSec: 60 }, async () => {
    hits += 1;
    return jsonResponse({ count: 100 });
  });
  assert.equal(hits, 1);

  // Rate limiter
  const rl = createEdgeRateLimiter({ limit: 2, windowSec: 60 });
  assert.equal((await rl.check('client1')).allowed, true);
  assert.equal((await rl.check('client1')).allowed, true);
  assert.equal((await rl.check('client1')).allowed, false);
});

test('worker-kit stateless OAuth relay blocks open redirects and forwards valid callbacks', () => {
  const validState = encodeOAuthRelayState({
    targetCallback: 'http://localhost:4310/api/oauth/callback/youtube',
    innerState: 'csrf_xyz',
  });
  const okRes = resolveOAuthRelayRedirect('youtube', new URLSearchParams({ state: validState, code: 'auth_code_1' }));
  assert.equal(okRes.ok, true);
  assert.match(okRes.redirectUrl, /^http:\/\/localhost:4310\/api\/oauth\/callback\/youtube\?/);
  assert.match(okRes.redirectUrl, /code=auth_code_1/);
  assert.match(okRes.redirectUrl, /state=csrf_xyz/);

  const evilState = encodeOAuthRelayState({
    targetCallback: 'https://evil.example.com/steal',
    innerState: 'x',
  });
  const blocked = resolveOAuthRelayRedirect('youtube', new URLSearchParams({ state: evilState, code: 'abc' }));
  assert.equal(blocked.ok, false);
  assert.match(blocked.error, /Open-redirect blocked/);
});

test('worker-kit WebCrypto HKDF AES-256-GCM edge vault encrypts and decrypts cleanly', async () => {
  const vault = createEdgeCryptoVault({ masterSecret: 'super-strong-edge-secret-key-2026' });
  const env = await vault.encrypt('sk-edge-secret-value');
  assert.ok(env.ct && env.iv);
  assert.equal(await vault.decrypt(env), 'sk-edge-secret-value');
});
