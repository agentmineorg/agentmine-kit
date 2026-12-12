# @agentmine/secrets-local

> Zero-exposure Layer-1 ($0) AES-256-GCM secret vault, host-pinning policy guard, masked BYOK key store, and log redactor.

- **Layer:** `L1 ($0 tokens)` · **Zero external runtime dependencies**
- **Source:** 1 file(s), 412 LOC · **Tests:** 2 test suite(s), 173 LOC
- **Entry:** `./src/index.mjs`

## Quick Start (Runnable Example)

Run directly from this package directory:

```bash
node packages/secrets-local/examples/basic.mjs
```

```js
import crypto from 'node:crypto';
import {
  encryptSecretValue,
  decryptSecretValue,
  isHostAllowed,
  narrowAllowedHosts,
  redactSecretsFromText,
  maskSecret,
} from '@agentmine/secrets-local';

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
```

## Exported API (14)

| Export | Type |
|---|---|
| `DEFAULT_KEY_PROVIDERS` | array constant |
| `KNOWN_PROVIDER_HOSTS` | object constant |
| `createEncryptedKeyStore` | function |
| `decryptSecretValue` | function |
| `encryptSecretValue` | function |
| `isHostAllowed` | function |
| `loadEnvFileKeys` | function |
| `loadOrCreateMasterKey` | function |
| `maskSecret` | function |
| `narrowAllowedHosts` | function |
| `normalizeHostPattern` | function |
| `redactSecretsFromText` | function |
| `suggestAllowedHosts` | function |
| `validateSecretName` | function |

## Testing

```bash
node --test packages/secrets-local/test/*.test.mjs
```
