import {
  evaluateDomainPolicy,
  isActionBlocked,
  requiresConfirmation,
  validateRecipe,
} from '../src/index.mjs';

const allowlist = {
  'x.com': { enabled: true, level: 'autonomous' },
};

const policyX = evaluateDomainPolicy('https://x.com/i/bookmarks', allowlist);
const policyStripe = evaluateDomainPolicy('https://checkout.stripe.com/pay/cs_123', allowlist);
const publishGate = requiresConfirmation({
  domainPolicy: policyX.level,
  action: 'click',
  targetLabel: 'Post Now',
});
const recipeCheck = validateRecipe(
  {
    id: 'read_bookmarks',
    startUrl: 'https://x.com/i/bookmarks',
    steps: [{ action: 'wait_for', targetLabel: 'Bookmarks' }, { action: 'scroll', value: '500' }],
  },
  { allowlistMap: allowlist }
);

console.log({
  xAllowed: policyX.allowed,
  stripeBlocked: !policyStripe.allowed,
  payActionBlocked: isActionBlocked({ action: 'click', targetLabel: 'Pay Now' }).blocked,
  publishRequiresConfirm: publishGate.confirm,
  recipeValid: recipeCheck.valid,
});
