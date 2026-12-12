import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildOtpAuthUri,
  derToP1363,
  generateChallengeBase64Url,
  generateTotpCode,
  generateTotpSecret,
  parseAuthenticatorData,
  resolveRpId,
  validateSignCount,
  verifyTotpCode,
} from '../src/index.mjs';

test('webauthn-totp generates and verifies RFC 6238 TOTP codes with replay protection', async () => {
  const secret = generateTotpSecret();
  assert.ok(secret.length >= 32);
  const uri = buildOtpAuthUri({ secret, accountName: 'founder@agentmine.org' });
  assert.match(uri, /^otpauth:\/\/totp\/AgentMine/);

  const fixedNow = 1_765_000_000_000;
  const { code, step } = await generateTotpCode(secret, { nowMs: fixedNow });
  assert.match(code, /^\d{6}$/);

  const ok = await verifyTotpCode(secret, code, { nowMs: fixedNow });
  assert.equal(ok.valid, true);
  assert.equal(ok.step, step);

  // Replay protection rejects reusing the same step
  const replay = await verifyTotpCode(secret, code, { nowMs: fixedNow, lastUsedStep: step });
  assert.equal(replay.valid, false);
});

test('webauthn-totp handles DER->P1363 conversion, RP ID, authData flags, and clone detection', () => {
  assert.equal(resolveRpId('desk.agentmine.org'), 'agentmine.org');
  assert.equal(resolveRpId('localhost:4313'), 'localhost');
  assert.ok(generateChallengeBase64Url().length >= 40);

  // Valid minimal DER sequence for 32-byte r=1, s=2
  const der = new Uint8Array([0x30, 0x06, 0x02, 0x01, 0x01, 0x02, 0x01, 0x02]);
  const p1363 = derToP1363(der);
  assert.equal(p1363.length, 64);
  assert.equal(p1363[31], 1);
  assert.equal(p1363[63], 2);

  const authData = new Uint8Array(37);
  authData[32] = 0x05; // UP + UV
  authData[36] = 7; // signCount = 7
  const parsed = parseAuthenticatorData(authData);
  assert.equal(parsed.userPresent, true);
  assert.equal(parsed.userVerified, true);
  assert.equal(parsed.signCount, 7);

  assert.equal(validateSignCount(6, 7).ok, true);
  assert.equal(validateSignCount(7, 7).clonedSuspected, true);
});
