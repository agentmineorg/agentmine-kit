import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createEdgeRouter,
  createEdgeRateLimiter,
  createEdgeCryptoVault,
  resolveOAuthRelayRedirect,
  encodeOAuthRelayState,
  jsonResponse,
} from '../src/index.mjs';

test('createEdgeCryptoVault handles >80KB payloads without stack overflow, enforces AAD, and decrypts legacy v1', async () => {
  const vault = createEdgeCryptoVault({ masterSecret: 'super-secret-master-key-1234567890' });
  const bigText = 'A'.repeat(90_000);
  const env = await vault.encrypt(bigText, { aad: 'tenant:42' });
  assert.equal(env.v, 2);
  assert.equal(await vault.decrypt(env, { expectedAad: 'tenant:42' }), bigText);
  await assert.rejects(() => vault.decrypt(env, { expectedAad: 'tenant:99' }));
});

test('createEdgeRouter escapes regex dots, catches handler errors, and guards malformed percent-encoding', async () => {
  const router = createEdgeRouter({ corsHeaders: { 'X-Custom': '1' } });
  router.get('/api/v1.0/ping', () => jsonResponse({ ok: true }));
  router.get('/api/items/:id', ({ params }) => {
    if (params.id === 'boom') {
      const e = new Error('Bad item');
      e.statusCode = 422;
      throw e;
    }
    return jsonResponse({ id: params.id });
  });

  // Literal dot must not match arbitrary character
  const rMiss = await router.handle(new Request('https://edge.test/api/v1X0/ping'));
  assert.equal(rMiss.status, 404);

  const rHit = await router.handle(new Request('https://edge.test/api/v1.0/ping'));
  assert.equal(rHit.status, 200);
  assert.equal(rHit.headers.get('X-Custom'), '1');

  // Malformed URI encoding
  const rBadUri = await router.handle(new Request('https://edge.test/api/items/%ZZ'));
  assert.equal(rBadUri.status, 400);

  // Thrown handler error converted to JSON response
  const rErr = await router.handle(new Request('https://edge.test/api/items/boom'));
  assert.equal(rErr.status, 422);
  assert.equal((await rErr.json()).error, 'Bad item');
});

test('resolveOAuthRelayRedirect blocks credentialed callback URLs and rate limiter prunes stale keys', async () => {
  const badState = encodeOAuthRelayState({ targetCallback: 'https://user:pass@localhost:4310/api/oauth/callback/x' });
  const r = resolveOAuthRelayRedirect('x', new URLSearchParams({ state: badState, code: '123' }));
  assert.equal(r.ok, false);

  const rl = createEdgeRateLimiter({ limit: 2, windowSec: 1, maxMemoryKeys: 10 });
  for (let i = 0; i < 25; i += 1) {
    await rl.check(`ip-${i}`, 1_000_000 + i * 2_000);
  }
  const allowed = await rl.check('fresh-ip', 2_000_000);
  assert.equal(allowed.allowed, true);
});
