import test from 'node:test';
import assert from 'node:assert/strict';
import {
  isOriginBlocked,
  isActionBlocked,
  validateRecipe,
  createBridgeClient,
} from '../src/index.mjs';

test('browser-sdk blocks dangerous URI schemes, credentialed URLs, and bilingual payment/delete buttons', () => {
  assert.equal(isOriginBlocked('https://user:pass@x.com/home').blocked, true);
  assert.equal(isActionBlocked({ action: 'fill', value: ' \t javascript:alert(1)' }).blocked, true);
  assert.equal(isActionBlocked({ action: 'fill', value: 'data:text/html,<script>alert(1)</script>' }).blocked, true);
  assert.equal(isActionBlocked({ action: 'click', targetLabel: 'Pagar ahora $49' }).blocked, true);
  assert.equal(isActionBlocked({ action: 'click', targetLabel: 'Eliminar mi cuenta' }).blocked, true);
});

test('validateRecipe validates structured automation recipes against safety & domain allowlists', () => {
  const good = validateRecipe(
    {
      id: 'sync_x_bookmarks',
      startUrl: 'https://x.com/i/bookmarks',
      steps: [
        { action: 'wait_for', targetLabel: 'Bookmarks' },
        { action: 'scroll', value: '600' },
      ],
    },
    { allowlistMap: { 'x.com': { enabled: true, level: 'autonomous' } } }
  );
  assert.equal(good.valid, true);

  const bad = validateRecipe({
    id: 'bad_recipe',
    startUrl: 'https://checkout.stripe.com/pay/cs_123',
    steps: [{ action: 'click', targetLabel: 'Pay Now' }],
  });
  assert.equal(bad.valid, false);
  assert.ok(bad.errors.length >= 2);
});

test('createBridgeClient grantDomains reports rejectedDomains for blocked origins', async () => {
  const mockFetch = async () => ({ ok: true, status: 200, json: async () => ({ ok: true, policies: {} }) });
  const client = createBridgeClient({ fetchImpl: mockFetch });
  const res = await client.grantDomains({
    sessionToken: 'am_ses_abc',
    workspaceId: 'ws_1',
    domains: ['x.com', 'paypal.com', 'chase.com'],
  });
  assert.equal(res.ok, true);
  assert.deepEqual(res.allowedDomains, ['x.com']);
  assert.equal(res.rejectedDomains.length, 2);
});
