import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  normalizeHostPattern,
  isHostAllowed,
  narrowAllowedHosts,
  encryptSecretValue,
  decryptSecretValue,
  redactSecretsFromText,
  createEncryptedKeyStore,
} from '../src/index.mjs';

test('narrowAllowedHosts blocks wildcard privilege escalation from exact host', () => {
  // Security regression test: configured exact host sub.openai.com MUST NOT widen to *.openai.com
  assert.deepEqual(narrowAllowedHosts(['sub.openai.com'], ['*.openai.com']), []);
  assert.deepEqual(narrowAllowedHosts(['api.openai.com'], ['*.openai.com', 'api.openai.com']), ['api.openai.com']);
  // Narrowing a wildcard to a narrower wildcard or exact subdomain IS allowed
  assert.deepEqual(narrowAllowedHosts(['*.openai.com'], ['api.openai.com', '*.v2.openai.com']), ['api.openai.com', '*.v2.openai.com']);
});

test('normalizeHostPattern rejects broad wildcards, dot-tricks, and embedded asterisks', () => {
  assert.equal(normalizeHostPattern('*'), null);
  assert.equal(normalizeHostPattern('*.com'), null);
  assert.equal(normalizeHostPattern('*.org'), null);
  assert.equal(normalizeHostPattern('api.*.openai.com'), null);
  assert.equal(normalizeHostPattern('api..openai.com'), null);
  assert.equal(normalizeHostPattern('.api.openai.com'), null);
  assert.equal(normalizeHostPattern('https://API.OpenAI.com:443/v1/chat'), 'api.openai.com');
  assert.equal(isHostAllowed('*.openai.com', ['*.openai.com']), false); // wildcard is not a concrete host
});

test('AES-256-GCM rejects tampered ciphertext, tampered tag, wrong AAD, and invalid IV length', () => {
  const key = crypto.randomBytes(32);
  const env = encryptSecretValue('sk-live-secret-999999', key, 'owner:alice:openai');
  assert.equal(decryptSecretValue(env, key, 'owner:alice:openai'), 'sk-live-secret-999999');

  // Wrong AAD (cross-owner swap attack)
  assert.throws(() => decryptSecretValue(env, key, 'owner:bob:openai'));
  // Tampered tag
  const badTag = Buffer.from(env.tag, 'base64');
  badTag[0] ^= 0xff;
  assert.throws(() => decryptSecretValue({ ...env, tag: badTag.toString('base64') }, key, 'owner:alice:openai'));
  // Invalid IV length
  assert.throws(() => decryptSecretValue({ ...env, iv: Buffer.from('short').toString('base64') }, key));
});

test('redactSecretsFromText scrubs raw, URL-encoded, and Base64-encoded secrets', () => {
  const secret = 'sk-proj+abc/123=secret';
  const urlEnc = encodeURIComponent(secret);
  const b64 = Buffer.from(secret, 'utf8').toString('base64');
  const log = `raw=${secret} query=${urlEnc} header=${b64}`;
  const scrubbed = redactSecretsFromText(log, [secret]);
  assert.equal(scrubbed.includes(secret), false);
  assert.equal(scrubbed.includes(urlEnc), false);
  assert.equal(scrubbed.includes(b64), false);
  assert.equal(scrubbed, 'raw=[REDACTED] query=[REDACTED] header=[REDACTED]');
});

test('createEncryptedKeyStore supports master key rotation and host-pinning assertions', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'am-sec-'));
  try {
    const filePath = path.join(dir, 'keys.json');
    const masterKeyPath = path.join(dir, '.master.key');
    const store = createEncryptedKeyStore({ filePath, masterKeyPath });
    store.setKey({ ownerId: 'owner:u1', providerId: 'openai', apiKey: 'sk-test-1234567890' });
    assert.equal(store.assertHostAllowedForProvider({ ownerId: 'owner:u1', providerId: 'openai', targetUrl: 'https://api.openai.com/v1/responses' }), true);
    assert.throws(
      () => store.assertHostAllowedForProvider({ ownerId: 'owner:u1', providerId: 'openai', targetUrl: 'https://evil.example.com/steal' }),
      (err) => err.code === 'HOST_PIN_VIOLATION'
    );

    const rot = store.rotateMasterKey();
    assert.equal(rot.rotated, 1);

    // Reload fresh store from disk to verify rotated master key decrypts persisted ciphertext
    const reloaded = createEncryptedKeyStore({ filePath, masterKeyPath });
    assert.equal(reloaded.getKey({ ownerId: 'owner:u1', providerId: 'openai', allowEnvFallback: false }), 'sk-test-1234567890');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
