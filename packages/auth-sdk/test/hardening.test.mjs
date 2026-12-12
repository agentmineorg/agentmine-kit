import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createPrincipalResolver,
  createSiteAuthStore,
  sanitizeRedirectUrl,
  ROLES,
} from '../src/index.mjs';

test('createSiteAuthStore supports self-contained scrypt registration, login, session verification, and logout', () => {
  const store = createSiteAuthStore();
  const reg = store.register({ email: 'admin@mysite.dev', password: 'strong-password-123', name: 'Site Admin' });
  assert.equal(reg.user.role, ROLES.OWNER); // First user automatically becomes Owner
  assert.equal(store.verifySession(reg.token)?.email, 'admin@mysite.dev');

  // Wrong password rejected
  assert.throws(() => store.login({ email: 'admin@mysite.dev', password: 'wrong-password' }));

  // Valid login issues a new verified session
  const logged = store.login({ email: 'admin@mysite.dev', password: 'strong-password-123' });
  assert.equal(store.verifySession(logged.token)?.id, reg.user.id);

  // Logout revokes token cleanly
  assert.equal(store.logout(logged.token), true);
  assert.equal(store.verifySession(logged.token), null);
});

test('auth-sdk prevents X-User-Role privilege escalation while allowing owner downscoping', async () => {
  const mockFetch = async () => ({
    ok: true,
    json: async () => ({
      authenticated: true,
      user: { id: 'u_viewer', email: 'viewer@agentmine.org', role: ROLES.VIEWER, ownerId: 'owner:u_viewer' },
    }),
  });
  const resolver = createPrincipalResolver({ fetchImpl: mockFetch });

  // Viewer tries to escalate to owner via X-User-Role header -> MUST STAY viewer
  const resEscalation = await resolver.resolvePrincipal({
    headers: {
      host: 'kit.agentmine.org',
      cookie: 'am_session=am_ses_viewer_token_1234',
      'x-user-role': 'owner',
    },
  });
  assert.equal(resEscalation.ok, true);
  assert.equal(resEscalation.role, ROLES.VIEWER);

  // Local owner downscopes to viewer for UI preview -> ALLOWED
  const resDownscope = await resolver.resolvePrincipal({
    headers: {
      host: 'localhost:4315',
      'x-user-role': 'viewer',
    },
  });
  assert.equal(resDownscope.ok, true);
  assert.equal(resDownscope.role, ROLES.VIEWER);
});

test('sanitizeRedirectUrl blocks protocol-relative, backslash confusion, CRLF, and untrusted origins', () => {
  assert.equal(sanitizeRedirectUrl('/dashboard?tab=1'), '/dashboard?tab=1');
  assert.equal(sanitizeRedirectUrl('//evil.com/phish'), '/');
  assert.equal(sanitizeRedirectUrl('/\\evil.com/phish'), '/');
  assert.equal(sanitizeRedirectUrl('/ok\r\nSet-Cookie: evil=1'), '/');
  assert.equal(sanitizeRedirectUrl('javascript:alert(1)'), '/');
  assert.equal(sanitizeRedirectUrl('https://evil.com/steal'), '/');
  assert.equal(sanitizeRedirectUrl('https://kit.agentmine.org/app'), 'https://kit.agentmine.org/app');
});
