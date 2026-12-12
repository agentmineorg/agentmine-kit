import {
  generateTotpSecret,
  buildOtpAuthUri,
  generateTotpCode,
  verifyTotpCode,
  resolveRpId,
  validateSignCount,
} from '../src/index.mjs';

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
