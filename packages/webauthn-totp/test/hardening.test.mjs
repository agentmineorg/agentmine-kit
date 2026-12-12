import test from 'node:test';
import assert from 'node:assert/strict';
import {
  base32Encode,
  base32Decode,
  generateTotpCode,
  verifyTotpCode,
  buildOtpAuthUri,
  base64UrlEncode,
  base64UrlDecode,
  derToP1363,
  p1363ToDer,
  parseAuthenticatorData,
  verifyRpIdHash,
  validateSignCount,
} from '../src/index.mjs';

test('RFC 6238 official test vectors match for SHA-1, SHA-256, and SHA-512', async () => {
  // Official RFC 6238 Appendix B ASCII secrets
  const sha1Secret = base32Encode(new TextEncoder().encode('12345678901234567890'));
  const sha256Secret = base32Encode(new TextEncoder().encode('12345678901234567890123456789012'));
  const sha512Secret = base32Encode(new TextEncoder().encode('1234567890123456789012345678901234567890123456789012345678901234'));

  // Time = 59s -> 8-digit vectors from RFC 6238 Table 1
  const v1 = await generateTotpCode(sha1Secret, { nowMs: 59_000, digits: 8, algorithm: 'SHA-1' });
  const v256 = await generateTotpCode(sha256Secret, { nowMs: 59_000, digits: 8, algorithm: 'SHA-256' });
  const v512 = await generateTotpCode(sha512Secret, { nowMs: 59_000, digits: 8, algorithm: 'SHA-512' });

  assert.equal(v1.code, '94287082');
  assert.equal(v256.code, '46119246');
  assert.equal(v512.code, '90693936');

  const ok = await verifyTotpCode(sha256Secret, '46119246', { nowMs: 59_000, digits: 8, algorithm: 'SHA-256' });
  assert.equal(ok.valid, true);
});

test('TOTP rejects empty secrets, strict Base32 errors, and invalid otpauth params', async () => {
  await assert.rejects(() => generateTotpCode('!!!'), /0 bytes/);
  assert.throws(() => base32Decode('INVALID*CHAR', { strict: true }));
  assert.throws(() => buildOtpAuthUri({ secret: '' }));
  assert.throws(() => base64UrlDecode('bad*chars!'));
  // Large buffer base64url round-trip (>70KB, no stack overflow)
  const big = new Uint8Array(75_000);
  for (let i = 0; i < big.length; i += 1) big[i] = i & 0xff;
  assert.deepEqual(base64UrlDecode(base64UrlEncode(big)), big);
});

test('DER <-> P1363 round-trip and malformed DER bounds rejection', () => {
  const raw = new Uint8Array(64);
  raw[0] = 0x85; // high bit set -> forces DER 0x00 sign byte
  raw[31] = 0x11;
  raw[32] = 0x00;
  raw[33] = 0x7f;
  raw[63] = 0x22;
  const der = p1363ToDer(raw);
  const back = derToP1363(der);
  assert.deepEqual(back, raw);

  // Truncated / malformed DER buffers must throw cleanly
  assert.throws(() => derToP1363(new Uint8Array([0x30, 0x10, 0x02])));
  assert.throws(() => derToP1363(new Uint8Array([0x31, 0x06, 0x02, 0x01, 0x01, 0x02, 0x01, 0x01])));
  assert.throws(() => derToP1363(new Uint8Array([0x30, 0x06, 0x02, 0x20, 0x01, 0x02, 0x01, 0x01])));
});

test('parseAuthenticatorData extracts all flags and verifyRpIdHash validates SHA-256 RP ID', async () => {
  const rpHash = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode('agentmine.org')));
  const authData = new Uint8Array(37);
  authData.set(rpHash, 0);
  authData[32] = 0x01 | 0x04 | 0x08 | 0x10; // UP | UV | BE | BS
  authData[36] = 7;

  const parsed = parseAuthenticatorData(authData);
  assert.equal(parsed.userPresent, true);
  assert.equal(parsed.userVerified, true);
  assert.equal(parsed.backupEligible, true);
  assert.equal(parsed.backupState, true);
  assert.equal(parsed.signCount, 7);

  assert.equal(await verifyRpIdHash(parsed.rpIdHash, 'agentmine.org'), true);
  assert.equal(await verifyRpIdHash(parsed.rpIdHash, 'evil.org'), false);
  assert.equal(validateSignCount(-1, 5).ok, false);
});
