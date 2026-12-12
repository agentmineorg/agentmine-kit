import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  createEncryptedKeyStore,
  decryptSecretValue,
  encryptSecretValue,
  isHostAllowed,
  loadOrCreateMasterKey,
  maskSecret,
  narrowAllowedHosts,
  normalizeHostPattern,
  redactSecretsFromText,
  suggestAllowedHosts,
  validateSecretName,
} from '../src/index.mjs';

test('secrets-local encrypts/decrypts with AES-256-GCM AAD verification and masks values', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'am-sec-'));
  try {
    const keyPath = path.join(dir, '.master.key');
    const k1 = loadOrCreateMasterKey(keyPath);
    const k2 = loadOrCreateMasterKey(keyPath);
    assert.equal(k1.equals(k2), true);

    const env = encryptSecretValue('sk-live-super-secret-9999', k1, 'agentmine:v2:OPENAI');
    assert.equal(decryptSecretValue(env, k1, 'agentmine:v2:OPENAI'), 'sk-live-super-secret-9999');
    assert.throws(() => decryptSecretValue(env, k1, 'agentmine:v2:WRONG_AAD'));

    assert.equal(maskSecret('sk-live-super-secret-9999'), 'sk-l••••9999');
    assert.equal(maskSecret('short'), '••••••••');
    assert.equal(validateSecretName('GEMINI_API_KEY'), 'GEMINI_API_KEY');
    assert.throws(() => validateSecretName('bad-name!'));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('host-pinning policy blocks broad wildcards and enforces monotonic narrowing', () => {
  assert.equal(normalizeHostPattern('*'), null);
  assert.equal(normalizeHostPattern('*.com'), null);
  assert.equal(normalizeHostPattern('https://api.openai.com/v1/chat'), 'api.openai.com');
  assert.equal(normalizeHostPattern('*.googleapis.com'), '*.googleapis.com');

  assert.deepEqual(suggestAllowedHosts('OPENAI_API_KEY'), ['api.openai.com']);
  assert.equal(isHostAllowed('api.openai.com', ['api.openai.com']), true);
  assert.equal(isHostAllowed('evil.com', ['api.openai.com']), false);
  assert.equal(isHostAllowed('generativelanguage.googleapis.com', ['*.googleapis.com']), true);

  const narrowed = narrowAllowedHosts(['api.openai.com', 'api.groq.com'], ['api.openai.com', 'evil.com']);
  assert.deepEqual(narrowed, ['api.openai.com']);
});

test('createEncryptedKeyStore persists encrypted BYOK keys per owner and never leaks raw values', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'am-ks-'));
  try {
    const filePath = path.join(dir, 'keys.json');
    const masterKeyPath = path.join(dir, '.master.key');
    const store = createEncryptedKeyStore({ filePath, masterKeyPath, env: {} });

    const saved = store.setKey({ ownerId: 'owner:founder', providerId: 'gemini', apiKey: 'am_test_provider_key_fixture_9999' });
    assert.equal(saved.configured, true);
    assert.equal(saved.masked, 'am_t••••9999');

    const rawOnDisk = fs.readFileSync(filePath, 'utf8');
    assert.equal(rawOnDisk.includes('am_test_provider_key_fixture_9999'), false);

    // Reload from disk and verify owner isolation
    const store2 = createEncryptedKeyStore({ filePath, masterKeyPath, env: {} });
    assert.equal(store2.getKey({ ownerId: 'owner:founder', providerId: 'gemini' }), 'am_test_provider_key_fixture_9999');
    assert.equal(store2.getKey({ ownerId: 'owner:qa-bot', providerId: 'gemini' }), '');

    const status = store2.getMaskedStatus({ ownerId: 'owner:founder' });
    const gem = status.find((s) => s.id === 'gemini');
    assert.equal(gem.configured, true);
    assert.equal(gem.masked, 'am_t••••9999');
    assert.equal(JSON.stringify(status).includes('am_test_provider_key_fixture_9999'), false);

    const redacted = redactSecretsFromText('Error with key am_test_provider_key_fixture_9999 in header', ['am_test_provider_key_fixture_9999']);
    assert.equal(redacted, 'Error with key [REDACTED] in header');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
