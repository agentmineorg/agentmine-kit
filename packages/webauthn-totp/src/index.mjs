/**
 * @agentmine/webauthn-totp — Zero-Dependency RFC 6238 Replay-Protected TOTP 2FA
 * & WebAuthn Passkey Primitives (WebCrypto compatible for Node >= 20 & Cloudflare Workers).
 *
 * Extracted from antigravity-secret-vault/src/{totp,webauthn}.mjs and agentmine-auth/src/webauthn.js.
 */

const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const TOTP_ALGORITHMS = Object.freeze({
  'SHA-1': 'SHA1',
  SHA1: 'SHA1',
  'SHA-256': 'SHA256',
  SHA256: 'SHA256',
  'SHA-512': 'SHA512',
  SHA512: 'SHA512',
});

function normalizeTotpHash(algorithm = 'SHA-1') {
  const upper = String(algorithm || 'SHA-1').trim().toUpperCase();
  if (upper === 'SHA1' || upper === 'SHA-1') return { subtle: 'SHA-1', uri: 'SHA1' };
  if (upper === 'SHA256' || upper === 'SHA-256') return { subtle: 'SHA-256', uri: 'SHA256' };
  if (upper === 'SHA512' || upper === 'SHA-512') return { subtle: 'SHA-512', uri: 'SHA512' };
  throw new Error(`Unsupported TOTP hash algorithm "${algorithm}". Expected SHA-1, SHA-256, or SHA-512.`);
}

export function base32Encode(bytes) {
  const arr = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes || []);
  let bits = 0;
  let value = 0;
  let out = '';
  for (let i = 0; i < arr.length; i += 1) {
    value = (value << 8) | arr[i];
    bits += 8;
    while (bits >= 5) {
      out += BASE32_ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += BASE32_ALPHABET[(value << (5 - bits)) & 31];
  return out;
}

export function base32Decode(str, { strict = false } = {}) {
  const raw = String(str || '').toUpperCase().replace(/[\s=-]+/g, '');
  if (strict && /[^A-Z2-7]/.test(raw)) {
    throw new Error('Invalid Base32 character in input.');
  }
  const clean = raw.replace(/[^A-Z2-7]/g, '');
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
  const len = Math.max(10, Math.min(64, Math.floor(Number(byteLen) || 20)));
  const buf = new Uint8Array(len);
  globalThis.crypto.getRandomValues(buf);
  return base32Encode(buf);
}

export function buildOtpAuthUri({
  secret,
  accountName = 'user@agentmine.org',
  issuer = 'AgentMine',
  period = 30,
  digits = 6,
  algorithm = 'SHA-1',
} = {}) {
  if (!secret || base32Decode(secret).length === 0) {
    throw new Error('Valid Base32 secret is required to build an otpauth URI.');
  }
  const { uri } = normalizeTotpHash(algorithm);
  const safeDigits = Number(digits) === 8 ? 8 : 6;
  const safePeriod = Math.max(10, Math.min(300, Math.floor(Number(period) || 30)));
  const label = `${encodeURIComponent(issuer)}:${encodeURIComponent(accountName)}`;
  return `otpauth://totp/${label}?secret=${encodeURIComponent(secret)}&issuer=${encodeURIComponent(issuer)}&algorithm=${uri}&digits=${safeDigits}&period=${safePeriod}`;
}

export async function generateTotpCode(secretBase32, { nowMs = Date.now(), periodSec = 30, digits = 6, algorithm = 'SHA-1' } = {}) {
  const keyBytes = base32Decode(secretBase32);
  if (keyBytes.length === 0) {
    throw new Error('TOTP secret decoded to 0 bytes; provide a valid Base32 secret.');
  }
  const safePeriod = Math.max(1, Number(periodSec) || 30);
  const safeDigits = Math.max(6, Math.min(8, Math.floor(Number(digits) || 6)));
  const { subtle } = normalizeTotpHash(algorithm);

  const counter = Math.floor(Number(nowMs) / 1000 / safePeriod);
  if (!Number.isFinite(counter) || counter < 0) {
    throw new Error('Invalid timestamp for TOTP calculation.');
  }
  const counterBuf = new Uint8Array(8);
  let tmp = counter;
  for (let i = 7; i >= 0; i -= 1) {
    counterBuf[i] = tmp & 0xff;
    tmp = Math.floor(tmp / 256);
  }
  const cryptoKey = await globalThis.crypto.subtle.importKey(
    'raw',
    keyBytes,
    { name: 'HMAC', hash: subtle },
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
  const mod = 10 ** safeDigits;
  const remainingSec = safePeriod - (Math.floor(Number(nowMs) / 1000) % safePeriod);
  return { code: String(binCode % mod).padStart(safeDigits, '0'), step: counter, remainingSec };
}

/**
 * Verifies a 6-8 digit RFC 6238 TOTP code within +/- `window` steps and enforces replay protection
 * when `lastUsedStep` is provided (rejects codes from steps <= lastUsedStep).
 */
export async function verifyTotpCode(
  secretBase32,
  code,
  { nowMs = Date.now(), periodSec = 30, digits = 6, window = 1, lastUsedStep = -1, algorithm = 'SHA-1' } = {}
) {
  const safeDigits = Math.max(6, Math.min(8, Math.floor(Number(digits) || 6)));
  const safeWindow = Math.max(0, Math.min(5, Math.floor(Number(window) ?? 1)));
  const cleanCode = String(code || '').replace(/[\s-]+/g, '');
  if (!new RegExp(`^\\d{${safeDigits}}$`).test(cleanCode)) {
    return { valid: false, reason: `Invalid code format (expected ${safeDigits} digits).` };
  }
  if (base32Decode(secretBase32).length === 0) {
    return { valid: false, reason: 'Invalid TOTP secret.' };
  }

  const baseStep = Math.floor(Number(nowMs) / 1000 / Math.max(1, Number(periodSec) || 30));
  for (let delta = -safeWindow; delta <= safeWindow; delta += 1) {
    const step = baseStep + delta;
    if (step < 0 || step <= lastUsedStep) continue;
    const { code: expected } = await generateTotpCode(secretBase32, {
      nowMs: step * periodSec * 1000,
      periodSec,
      digits: safeDigits,
      algorithm,
    });
    if (expected.length === cleanCode.length) {
      let diff = 0;
      for (let i = 0; i < expected.length; i += 1) diff |= expected.charCodeAt(i) ^ cleanCode.charCodeAt(i);
      if (diff === 0) return { valid: true, step, delta };
    }
  }
  return { valid: false, reason: 'Code expired, invalid, or already used.' };
}

export function base64UrlEncode(bytes) {
  const arr = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes || []);
  const CHUNK = 0x8000;
  let bin = '';
  for (let i = 0; i < arr.length; i += CHUNK) {
    bin += String.fromCharCode(...arr.subarray(i, i + CHUNK));
  }
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

export function base64UrlDecode(str) {
  const raw = String(str || '').trim();
  if (!/^[A-Za-z0-9_-]*={0,2}$/.test(raw)) {
    throw new Error('Invalid Base64URL string.');
  }
  const clean = raw.replace(/=+$/g, '');
  const padLen = (4 - (clean.length % 4)) % 4;
  if (padLen === 3) throw new Error('Invalid Base64URL length.');
  const padded = clean.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat(padLen);
  const bin = atob(padded);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) out[i] = bin.charCodeAt(i);
  return out;
}

export function generateChallengeBase64Url(bytes = 32) {
  const len = Math.max(16, Math.min(128, Math.floor(Number(bytes) || 32)));
  const buf = new Uint8Array(len);
  globalThis.crypto.getRandomValues(buf);
  return base64UrlEncode(buf);
}

export function resolveRpId(hostname = 'auth.agentmine.org', rootDomain = 'agentmine.org') {
  const h = String(hostname || '').trim().toLowerCase().split(':')[0];
  if (h === 'localhost' || h === '127.0.0.1' || h === '[::1]') return 'localhost';
  const root = String(rootDomain || 'agentmine.org').trim().toLowerCase();
  if (h === root || h.endsWith(`.${root}`)) return root;
  return h || root;
}

function readDerLength(buf, offset) {
  if (offset >= buf.length) throw new Error('Truncated DER length.');
  const first = buf[offset];
  if ((first & 0x80) === 0) return { length: first, nextOffset: offset + 1 };
  const numBytes = first & 0x7f;
  if (numBytes === 0 || numBytes > 2 || offset + 1 + numBytes > buf.length) {
    throw new Error('Invalid DER long-form length.');
  }
  let length = 0;
  for (let i = 0; i < numBytes; i += 1) {
    length = (length << 8) | buf[offset + 1 + i];
  }
  return { length, nextOffset: offset + 1 + numBytes };
}

/**
 * Converts ASN.1 DER ECDSA signature (used by WebAuthn ES256/ES384 authenticators)
 * to raw IEEE P1363 (r || s) format expected by WebCrypto `crypto.subtle.verify`.
 */
export function derToP1363(derBytes, coordBytes = 32) {
  const buf = derBytes instanceof Uint8Array ? derBytes : new Uint8Array(derBytes || []);
  if (buf.length < 8 || buf[0] !== 0x30) throw new Error('Invalid DER signature sequence.');
  const seq = readDerLength(buf, 1);
  if (seq.nextOffset + seq.length > buf.length) throw new Error('Truncated DER sequence.');
  let offset = seq.nextOffset;

  if (buf[offset] !== 0x02) throw new Error('Invalid DER integer tag for R.');
  const rHeader = readDerLength(buf, offset + 1);
  if (rHeader.length === 0 || rHeader.nextOffset + rHeader.length > buf.length) {
    throw new Error('Truncated DER integer for R.');
  }
  let r = buf.slice(rHeader.nextOffset, rHeader.nextOffset + rHeader.length);
  offset = rHeader.nextOffset + rHeader.length;

  if (offset >= buf.length || buf[offset] !== 0x02) throw new Error('Invalid DER integer tag for S.');
  const sHeader = readDerLength(buf, offset + 1);
  if (sHeader.length === 0 || sHeader.nextOffset + sHeader.length > buf.length) {
    throw new Error('Truncated DER integer for S.');
  }
  let s = buf.slice(sHeader.nextOffset, sHeader.nextOffset + sHeader.length);

  while (r.length > coordBytes && r[0] === 0) r = r.slice(1);
  while (s.length > coordBytes && s[0] === 0) s = s.slice(1);
  if (r.length > coordBytes || s.length > coordBytes) {
    throw new Error(`DER ECDSA integer exceeds ${coordBytes} bytes.`);
  }

  const out = new Uint8Array(coordBytes * 2);
  out.set(r, coordBytes - r.length);
  out.set(s, coordBytes * 2 - s.length);
  return out;
}

/**
 * Converts raw IEEE P1363 (r || s) ECDSA signature into ASN.1 DER encoding.
 */
export function p1363ToDer(rawBytes, coordBytes = 32) {
  const buf = rawBytes instanceof Uint8Array ? rawBytes : new Uint8Array(rawBytes || []);
  if (buf.length !== coordBytes * 2) throw new Error(`Expected ${coordBytes * 2}-byte P1363 signature.`);
  const encodeInt = (part) => {
    let i = 0;
    while (i < part.length - 1 && part[i] === 0) i += 1;
    const trimmed = part.slice(i);
    const needsPad = (trimmed[0] & 0x80) !== 0;
    const out = new Uint8Array(2 + trimmed.length + (needsPad ? 1 : 0));
    out[0] = 0x02;
    out[1] = trimmed.length + (needsPad ? 1 : 0);
    if (needsPad) {
      out[2] = 0x00;
      out.set(trimmed, 3);
    } else {
      out.set(trimmed, 2);
    }
    return out;
  };
  const r = encodeInt(buf.slice(0, coordBytes));
  const s = encodeInt(buf.slice(coordBytes));
  const totalLen = r.length + s.length;
  const seq = new Uint8Array(2 + totalLen);
  seq[0] = 0x30;
  seq[1] = totalLen;
  seq.set(r, 2);
  seq.set(s, 2 + r.length);
  return seq;
}

/**
 * Validates WebAuthn authenticatorData flags & signCount clone protection.
 */
export function parseAuthenticatorData(authDataBytes) {
  const buf = authDataBytes instanceof Uint8Array ? authDataBytes : new Uint8Array(authDataBytes || []);
  if (buf.length < 37) throw new Error('authenticatorData is too short.');
  const rpIdHash = buf.slice(0, 32);
  const flags = buf[32];
  const signCount = (buf[33] << 24) | (buf[34] << 16) | (buf[35] << 8) | buf[36];
  return {
    rpIdHash,
    flags,
    userPresent: Boolean(flags & 0x01),
    userVerified: Boolean(flags & 0x04),
    backupEligible: Boolean(flags & 0x08),
    backupState: Boolean(flags & 0x10),
    attestedCredentialDataIncluded: Boolean(flags & 0x40),
    extensionDataIncluded: Boolean(flags & 0x80),
    signCount: signCount >>> 0,
  };
}

export async function verifyRpIdHash(rpIdHashBytes, expectedRpId) {
  const expected = new Uint8Array(
    await globalThis.crypto.subtle.digest('SHA-256', new TextEncoder().encode(String(expectedRpId || '')))
  );
  const actual = rpIdHashBytes instanceof Uint8Array ? rpIdHashBytes : new Uint8Array(rpIdHashBytes || []);
  if (actual.length !== expected.length) return false;
  let diff = 0;
  for (let i = 0; i < expected.length; i += 1) diff |= actual[i] ^ expected[i];
  return diff === 0;
}

export function validateSignCount(previousCount, nextCount) {
  const prev = Number(previousCount || 0);
  const next = Number(nextCount || 0);
  if (!Number.isFinite(prev) || !Number.isFinite(next) || prev < 0 || next < 0) {
    return { ok: false, clonedSuspected: true, reason: 'Invalid negative or non-finite signCount.' };
  }
  if (prev === 0 && next === 0) return { ok: true, clonedSuspected: false };
  if (next > prev) return { ok: true, clonedSuspected: false };
  return { ok: false, clonedSuspected: true, reason: `Passkey signCount regression (${next} <= ${prev}) — possible cloned authenticator.` };
}

export { TOTP_ALGORITHMS };
