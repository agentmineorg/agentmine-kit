import {
  authorizeAction,
  assertNotSelfApproval,
  createConnectionModeMachine,
  generateSessionToken,
  pkceChallengeS256,
  CAPABILITIES,
  ROLES,
} from '../src/index.mjs';

const token = generateSessionToken();
const challenge = await pkceChallengeS256('sample-verifier-1234567890');
const perm = authorizeAction({
  principal: { id: 'u1', name: 'Operator', role: ROLES.OPERATOR },
  capability: CAPABILITIES.BULK_MUTATE,
});

assertNotSelfApproval({ authorActor: 'alice@agentmine.org', reviewerActor: 'bob@agentmine.org' });

const mode = createConnectionModeMachine();
mode.signIn({ id: 'u1', email: 'founder@agentmine.org', name: 'Founder' }, [{ id: 'ws_1', name: 'Main' }]);
const localState = mode.switchToLocal();
const cloudState = mode.switchToCloud();

console.log({
  maskedToken: token.masked,
  pkceChallengeLen: challenge.length,
  operatorCanBulkMutate: perm.allowed,
  switchedLocalThenCloud: [localState.modeLabel, cloudState.modeLabel],
});
