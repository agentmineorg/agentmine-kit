import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CAPABILITIES,
  CLOSED_VOCABULARY,
  CONNECTION_MODES,
  ROLES,
  assertNotSelfApproval,
  authorizeAction,
  buildCorsHeaders,
  buildSessionCookie,
  createConnectionModeMachine,
  createPrincipalResolver,
  extractSessionToken,
  generateSessionToken,
  isTrustedOrigin,
  parseCookies,
  pkceChallengeS256,
  sanitizeRedirectUrl,
  sha256Hex,
} from '../src/index.mjs';

test('auth-sdk handles session tokens, cookies, PKCE, origins, and CORS cleanly', async () => {
  const { raw, masked } = generateSessionToken();
  assert.ok(raw.startsWith('am_ses_'));
  assert.ok(masked.includes('••••'));

  const hash = await sha256Hex(raw);
  assert.equal(hash.length, 64);

  const challenge = await pkceChallengeS256('verifier-123');
  assert.ok(challenge.length > 20 && !challenge.includes('='));

  assert.equal(isTrustedOrigin('https://desk.agentmine.org'), true);
  assert.equal(isTrustedOrigin('http://localhost:4313'), true);
  assert.equal(isTrustedOrigin('chrome-extension://abcdef'), true);
  assert.equal(isTrustedOrigin('https://evil.example.com'), false);

  assert.equal(sanitizeRedirectUrl('https://bridge.agentmine.org/console', '/'), 'https://bridge.agentmine.org/console');
  assert.equal(sanitizeRedirectUrl('https://evil.example.com/phish', '/'), '/');
  assert.equal(sanitizeRedirectUrl('//evil.example.com', '/'), '/');

  const cookieStr = buildSessionCookie(raw, { hostname: 'desk.agentmine.org' });
  assert.match(cookieStr, /am_session=/);
  assert.match(cookieStr, /Domain=\.agentmine\.org/);
  assert.match(cookieStr, /HttpOnly/);

  const req = { headers: { cookie: `am_session=${encodeURIComponent(raw)}; foo=bar`, origin: 'https://desk.agentmine.org' } };
  assert.equal(extractSessionToken(req), raw);
  assert.equal(parseCookies(req.headers.cookie).foo, 'bar');
  const cors = buildCorsHeaders(req);
  assert.equal(cors['Access-Control-Allow-Origin'], 'https://desk.agentmine.org');
  assert.equal(cors['Access-Control-Allow-Credentials'], 'true');
});

test('createPrincipalResolver isolates QA-bot, verifies cached SSO, and supports localhost dev', async () => {
  let fetchCount = 0;
  const resolver = createPrincipalResolver({
    serviceToken: 'svc_secret_123',
    qaToken: 'am_qa_test_token_9999999999999999',
    fetchImpl: async () => {
      fetchCount += 1;
      return {
        ok: true,
        async json() {
          return { authenticated: true, user: { id: 'usr_1', email: 'founder@agentmine.org', name: 'Founder' } };
        },
      };
    },
  });

  // 1. Isolated QA account via header
  const qa = await resolver.resolvePrincipal({
    headers: { 'x-agentmine-qa-token': 'am_qa_test_token_9999999999999999', host: 'desk.agentmine.org' },
  });
  assert.equal(qa.ok, true);
  assert.equal(qa.isQaAccount, true);
  assert.equal(qa.ownerId, 'owner:qa-bot');

  // 2. SSO cookie verified + cached across 2 requests
  const { raw } = generateSessionToken();
  const ssoReq = { headers: { cookie: `am_session=${raw}`, host: 'desk.agentmine.org' } };
  const p1 = await resolver.resolvePrincipal(ssoReq);
  const p2 = await resolver.resolvePrincipal(ssoReq);
  assert.equal(p1.ok, true);
  assert.equal(p1.mode, 'agentmine_sso');
  assert.equal(p2.user.email, 'founder@agentmine.org');
  assert.equal(fetchCount, 1);

  // 3. Public domain unauthenticated returns 401 with loginUrl
  const unauth = await resolver.resolvePrincipal({ headers: { host: 'desk.agentmine.org' } });
  assert.equal(unauth.ok, false);
  assert.equal(unauth.status, 401);
  assert.match(unauth.loginUrl, /^https:\/\/auth\.agentmine\.org\/login\?redirect=/);

  // 4. Localhost dev remains frictionless
  const local = await resolver.resolvePrincipal({ headers: { host: '127.0.0.1:4320' } });
  assert.equal(local.ok, true);
  assert.equal(local.mode, 'local_owner');
});

test('RBAC authorization, domain scoping, separation of duties, and closed-vocabulary mode machine', () => {
  const viewerAuth = authorizeAction({
    principal: { id: 'a1', role: ROLES.VIEWER, allowedDomains: ['*.agentmine.org'] },
    capability: CAPABILITIES.DELETE,
    hostname: 'desk.agentmine.org',
  });
  assert.equal(viewerAuth.allowed, false);
  assert.equal(viewerAuth.code, 'RBAC_CAPABILITY_DENIED');

  const domainDenied = authorizeAction({
    principal: { id: 'a2', role: ROLES.OPERATOR, allowedDomains: ['x.com'] },
    capability: CAPABILITIES.WRITE,
    hostname: 'youtube.com',
  });
  assert.equal(domainDenied.allowed, false);
  assert.equal(domainDenied.code, 'RBAC_DOMAIN_DENIED');

  assert.throws(
    () => assertNotSelfApproval({ authorActor: 'alice@co.com', reviewerActor: 'alice@co.com' }),
    /Separation of duties/
  );
  assert.equal(
    assertNotSelfApproval({ authorActor: 'alice@co.com', reviewerActor: 'bob@co.com' }).allowed,
    true
  );

  // Closed-vocabulary 1-tap reversible connection mode machine
  const machine = createConnectionModeMachine();
  assert.equal(machine.getState().mode, CONNECTION_MODES.SIGNED_OUT);
  assert.equal(machine.getState().workspacesHeading, CLOSED_VOCABULARY.savedOnBrowser);
  assert.equal(machine.getState().canCreateCloudWorkspace, false);

  machine.signIn({ id: 'u1', email: 'u@agentmine.org', name: 'U' }, [{ id: 'ws1', name: 'Main' }]);
  assert.equal(machine.getState().mode, CONNECTION_MODES.CLOUD);
  assert.equal(machine.getState().workspacesHeading, CLOSED_VOCABULARY.yourWorkspaces);

  // Cloud -> Local preserves saved workspaces
  machine.switchToLocal();
  assert.equal(machine.getState().mode, CONNECTION_MODES.LOCAL);
  assert.equal(machine.getState().workspaces.length, 1);

  // Local -> Cloud restores seamlessly
  machine.switchToCloud();
  assert.equal(machine.getState().mode, CONNECTION_MODES.CLOUD);

  // Sign Out leaves zero ghost state
  machine.signOut();
  assert.equal(machine.getState().mode, CONNECTION_MODES.SIGNED_OUT);
  assert.equal(machine.getState().user, null);
});
