/**
 * @agentmine/webauthn-totp — Zero-Dependency RFC 6238 Replay-Protected TOTP 2FA
 * & WebAuthn Passkey Primitives (WebCrypto compatible for Node >= 20 & Cloudflare Workers).
 *
 * Extracted from antigravity-secret-vault/src/{totp,webauthn}.mjs and agentmine-auth/src/webauthn.js.
 */

const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

export function base32Encode(bytes) {
  let bits = 0;
  let value = 0;
  let out = '';
  for (let i = 0; i < bytes.length; i += 1) {
    value = (value << 8) | bytes[i];
    bits += 8;
    while (bits >= 5) {
      out += BASE32_ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += BASE32_ALPHABET[(value << (5 - bits)) & 31];
  return out;
}

export function base32Decode(str) {
  const clean = String(str || '').toUpperCase().replace(/[^A-Z2-7]/g, '');
  let bits = 0;
  let value = 0;
  const out = [];
  for (let i = 0; i < clean.length; i += 1) {
    const idx = BASE32_ALPHABET.indexOf(clean[i]);
    if (idx < 0) continue;
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return new Uint8Array(out);
}

export function generateTotpSecret(byteLen = 20) {
  const buf = new Uint8Array(byteLen);
  globalThis.crypto.getRandomValues(buf);
  return base32Encode(buf);
}

export function buildOtpAuthUri({ secret, accountName = 'user@agentmine.org', issuer = 'AgentMine', period = 30, digits = 6 } = {}) {
  const label = `${encodeURIComponent(issuer)}:${encodeURIComponent(accountName)}`;
  return `otpauth://totp/${label}?secret=${encodeURIComponent(secret)}&issuer=${encodeURIComponent(issuer)}&algorithm=SHA1&digits=${digits}&period=${period}`;
}

export async function generateTotpCode(secretBase32, { nowMs = Date.now(), periodSec = 30, digits = 6 } = {}) {
  const keyBytes = base32Decode(secretBase32);
  const counter = Math.floor(nowMs / 1000 / periodSec);
  const counterBuf = new Uint8Array(8);
  let tmp = counter;
  for (let i = 7; i >= 0; i -= 1) {
    counterBuf[i] = tmp & 0xff;
    tmp = Math.floor(tmp / 256);
  }
  const cryptoKey = await globalThis.crypto.subtle.importKey(
    'raw',
    keyBytes,
    { name: 'HMAC', hash: 'SHA-1' },
    false,
    ['sign']
  );
  const sig = new Uint8Array(await globalThis.crypto.subtle.sign('HMAC', cryptoKey, counterBuf));
  const offset = sig[sig.length - 1] & 0x0f;
  const binCode =
    ((sig[offset] & 0x7f) << 24) |
    ((sig[offset + 1] & 0xff) << 16) |
    ((sig[offset + 2] & 0xff) << 8) |
    (sig[offset + 3] & 0xff);
  const mod = 10 ** digits;
  return { code: String(binCode % mod).padStart(digits, '0'), step: counter };
}

/**
 * Verifies a 6-digit RFC 6238 TOTP code within +/- `window` steps and enforces replay protection
 * when `lastUsedStep` is provided (rejects codes from steps <= lastUsedStep).
 */
export async function verifyTotpCode(secretBase32, code, { nowMs = Date.now(), periodSec = 30, digits = 6, window = 1, lastUsedStep = -1 } = {}) {
  const cleanCode = String(code || '').replace(/\s+/g, '');
  if (!/^\d{6,8}$/.test(cleanCode)) return { valid: false, reason: 'Invalid code format.' };

  const baseStep = Math.floor(nowMs / 1000 / periodSec);
  for (let delta = -window; delta <= window; delta += 1) {
    const step = baseStep + delta;
    if (step <= lastUsedStep) continue;
    const { code: expected } = await generateTotpCode(secretBase32, { nowMs: step * periodSec * 1000, periodSec, digits });
    if (expected.length === cleanCode.length) {
      let diff = 0;
      for (let i = 0; i < expected.length; i += 1) diff |= expected.charCodeAt(i) ^ cleanCode.charCodeAt(i);
      if (diff === 0) return { valid: true, step };
    }
  }
  return { valid: false, reason: 'Code expired, invalid, or already used.' };
}

export function base64UrlEncode(bytes) {
  const arr = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let bin = '';
  for (let i = 0; i < arr.length; i += 1) bin += String.fromCharCode(arr[i]);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

export function base64UrlDecode(str) {
  const padded = String(str || '').replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((String(str || '').length + 3) % 4);
  const bin = atob(padded);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) out[i] = bin.charCodeAt(i);
  return out;
}

export function generateChallengeBase64Url(bytes = 32) {
  const buf = new Uint8Array(bytes);
  globalThis.crypto.getRandomValues(buf);
  return base64UrlEncode(buf);
}

export function resolveRpId(hostname = 'auth.agentmine.org', rootDomain = 'agentmine.org') {
  const h = String(hostname || '').toLowerCase().split(':')[0];
  if (h === 'localhost' || h === '127.0.0.1') return 'localhost';
  if (h === rootDomain || h.endsWith(`.${rootDomain}`)) return rootDomain;
  return h || rootDomain;
}

/**
 * Converts ASN.1 DER ECDSA signature (used by WebAuthn ES256 authenticators)
 * to raw IEEE P1363 64-byte (r || s) format expected by WebCrypto `crypto.subtle.verify`.
 */
export function derToP1363(derBytes) {
  const buf = derBytes instanceof Uint8Array ? derBytes : new Uint8Array(derBytes);
  if (buf[0] !== 0x30) throw new Error('Invalid DER signature sequence.');
  let offset = 2;
  if (buf[1] & 0x80) offset = 2 + (buf[1] & 0x7f);

  if (buf[offset] !== 0x02) throw new Error('Invalid DER integer tag for R.');
  const rLen = buf[offset + 1];
  let r = buf.slice(offset + 2, offset + 2 + rLen);
  offset += 2 + rLen;

  if (buf[offset] !== 0x02) throw new Error('Invalid DER integer tag for S.');
  const sLen = buf[offset + 1];
  let s = buf.slice(offset + 2, offset + 2 + sLen);

  while (r.length > 32 && r[0] === 0) r = r.slice(1);
  while (s.length > 32 && s[0] === 0) s = s.slice(1);
  if (r.length > 32 || s.length > 32) throw new Error('DER ECDSA integer exceeds 32 bytes.');

  const out = new Uint8Array(64);
  out.set(r, 32 - r.length);
  out.set(s, 64 - s.length);
  return out;
}

/**
 * Validates WebAuthn authenticatorData flags & signCount clone protection.
 */
export function parseAuthenticatorData(authDataBytes) {
  const buf = authDataBytes instanceof Uint8Array ? authDataBytes : new Uint8Array(authDataBytes);
  if (buf.length < 37) throw new Error('authenticatorData is too short.');
  const rpIdHash = buf.slice(0, 32);
  const flags = buf[32];
  const signCount = (buf[33] << 24) | (buf[34] << 16) | (buf[35] << 8) | buf[36];
  return {
    rpIdHash,
    userPresent: Boolean(flags & 0x01),
    userVerified: Boolean(flags & 0x04),
    signCount: signCount >>> 0,
  };
}

export function validateSignCount(previousCount, nextCount) {
  const prev = Number(previousCount || 0);
  const next = Number(nextCount || 0);
  if (prev === 0 && next === 0) return { ok: true, clonedSuspected: false };
  if (next > prev) return { ok: true, clonedSuspected: false };
  return { ok: false, clonedSuspected: true, reason: `Passkey signCount regression (${next} <= ${prev}) — possible cloned authenticator.` };
}
