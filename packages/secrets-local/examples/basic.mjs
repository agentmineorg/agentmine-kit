import crypto from 'node:crypto';
import {
  encryptSecretValue,
  decryptSecretValue,
  isHostAllowed,
  narrowAllowedHosts,
  redactSecretsFromText,
  maskSecret,
} from '../src/index.mjs';

const masterKey = crypto.randomBytes(32);
const apiKey = 'sk-demo-1234567890abcdef';
const envelope = encryptSecretValue(apiKey, masterKey, 'owner:demo:openai');
const decrypted = decryptSecretValue(envelope, masterKey, 'owner:demo:openai');

const allowed = isHostAllowed('api.openai.com', ['api.openai.com']);
const narrowed = narrowAllowedHosts(['*.openai.com'], ['api.openai.com', 'evil.com']);
const redacted = redactSecretsFromText(`Authorization: Bearer ${apiKey}`, [apiKey]);

console.log({
  roundTripMatches: decrypted === apiKey,
  masked: maskSecret(apiKey),
  hostAllowed: allowed,
  narrowedHosts: narrowed,
  redactedLog: redacted,
});
