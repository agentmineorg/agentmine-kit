# @agentmine/webauthn-totp

> Zero-dependency Layer-1 ($0) RFC 6238 replay-protected TOTP 2FA and WebAuthn Passkey cryptographic helpers (ES256 DER->P1363, SPKI import, RP ID & origin checks) for Node and Edge Workers.

- **Layer:** `L1 ($0 tokens)` · **Zero external runtime dependencies**
- **Source:** 1 file(s), 337 LOC · **Tests:** 2 test suite(s), 140 LOC
- **Entry:** `./src/index.mjs`

## Quick Start (Runnable Example)

Run directly from this package directory:

```bash
node packages/webauthn-totp/examples/basic.mjs
```

```js
import {
  generateTotpSecret,
  buildOtpAuthUri,
  generateTotpCode,
  verifyTotpCode,
  resolveRpId,
  validateSignCount,
} from '@agentmine/webauthn-totp';

const secret = generateTotpSecret();
const uri = buildOtpAuthUri({ secret, accountName: 'founder@agentmine.org', issuer: 'AgentMine' });
const { code, step } = await generateTotpCode(secret);

const firstVerify = await verifyTotpCode(secret, code);
const replayVerify = await verifyTotpCode(secret, code, { lastUsedStep: firstVerify.step });

console.log({
  otpAuthUriPrefix: uri.slice(0, 32),
  generatedStep: step,
  firstVerifyValid: firstVerify.valid,
  replayRejected: !replayVerify.valid,
  rpId: resolveRpId('kit.agentmine.org'),
  signCountRegressionBlocked: !validateSignCount(10, 9).ok,
});
```

## Exported API (16)

| Export | Type |
|---|---|
| `TOTP_ALGORITHMS` | object constant |
| `base32Decode` | function |
| `base32Encode` | function |
| `base64UrlDecode` | function |
| `base64UrlEncode` | function |
| `buildOtpAuthUri` | function |
| `derToP1363` | function |
| `generateChallengeBase64Url` | function |
| `generateTotpCode` | function |
| `generateTotpSecret` | function |
| `p1363ToDer` | function |
| `parseAuthenticatorData` | function |
| `resolveRpId` | function |
| `validateSignCount` | function |
| `verifyRpIdHash` | function |
| `verifyTotpCode` | function |

## Testing

```bash
node --test packages/webauthn-totp/test/*.test.mjs
```
