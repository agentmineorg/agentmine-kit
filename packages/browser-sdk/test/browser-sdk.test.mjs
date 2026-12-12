import test from 'node:test';
import assert from 'node:assert/strict';
import {
  RISK_LEVELS,
  createBridgeClient,
  evaluateDomainPolicy,
  isActionBlocked,
  isOriginBlocked,
  requiresConfirmation,
} from '../src/index.mjs';
import { createTimeSeriesTracker } from '../../site-intelligence/src/index.mjs';

test('browser-sdk enforces default-deny domain policy and payment/deletion hard blocks', () => {
  assert.equal(isOriginBlocked('https://checkout.stripe.com/c/pay').blocked, true);
  assert.equal(isOriginBlocked('https://x.com/home').blocked, false);
  assert.equal(isActionBlocked({ targetLabel: 'Pay Now', action: 'click' }).blocked, true);
  assert.equal(isActionBlocked({ value: 'javascript:alert(1)', action: 'fill' }).blocked, true);

  assert.equal(evaluateDomainPolicy('https://x.com/home', {}).allowed, false);
  const allowed = evaluateDomainPolicy('https://x.com/home', { 'x.com': { enabled: true, level: 'autonomous' } });
  assert.equal(allowed.allowed, true);
  assert.equal(allowed.level, RISK_LEVELS.AUTONOMOUS);

  const pubConfirm = requiresConfirmation({ domainPolicy: RISK_LEVELS.AUTONOMOUS, action: 'click', targetLabel: 'Publish Post' });
  assert.equal(pubConfirm.confirm, true);
});

test('browser-sdk composes remote bridge discovery + RPC + Site Intelligence tracking', async () => {
  const calls = [];
  const client = createBridgeClient({
    fetchImpl: async (url, init) => {
      calls.push({ url, method: init.method });
      if (url.endsWith('/api/v1/me')) {
        return { ok: true, status: 200, async json() { return { ok: true, authenticated: true, workspaces: [{ workspaceId: 'ws_1', workspaceName: 'Desk' }] }; } };
      }
      if (url.endsWith('/overview')) {
        return { ok: true, status: 200, async json() { return { ok: true, workspace: { name: 'Desk' }, browsers: [{ id: 'br_1', name: 'PC Chrome', online: true }], policies: {} }; } };
      }
      const body = JSON.parse(init.body || '{}');
      if (body.method === 'browser_ensure_tab') {
        return { ok: true, status: 200, async json() { return { ok: true, result: { tabId: 42, url: 'https://x.com/home', title: 'Home / X' } }; } };
      }
      return {
        ok: true,
        status: 200,
        async json() {
          return {
            ok: true,
            result: {
              nodes: [{ role: 'article', name: '@agentmine shipped Site Intelligence SDK — 9.5K views 310 likes 24 replies' }],
            },
          };
        },
      };
    },
  });

  const list = await client.listBrowsers({ sessionToken: 'am_ses_abc123456789' });
  assert.equal(list.ok, true);
  assert.equal(list.browsers.length, 1);
  assert.equal(list.browsers[0].online, true);

  const tracker = createTimeSeriesTracker();
  const intel = await client.inspectUrlWithIntelligence({
    sessionToken: 'am_ses_abc123456789',
    workspaceId: 'ws_1',
    browserId: 'br_1',
    url: 'https://x.com/home',
    tracker,
  });
  assert.equal(intel.ok, true);
  assert.equal(intel.count, 1);
  assert.equal(tracker.listEntities().length, 1);
});
