import test from 'node:test';
import assert from 'node:assert/strict';
import {
  classifyEmotionVector,
  detectAiSlop,
  detectSourceMisuse,
  evaluateDraftQuality,
  scoreWithTasteProfile,
} from '../src/index.mjs';

test('content-gates detects AI slop, verbatim copy, first-person impersonation, and silent Shorts at $0', () => {
  assert.ok(detectAiSlop('Let us delve into this revolutionary paradigm shift').length >= 3);

  const copyCheck = detectSourceMisuse({
    draftText: 'Yesterday I bought ten thousand shares of Nvidia before earnings and doubled my money.',
    sourceText: 'Yesterday I bought ten thousand shares of Nvidia before earnings and retired early.',
  });
  assert.equal(copyCheck.misuse, true);
  assert.ok(copyCheck.verbatimMatch);

  const cleanDraft = evaluateDraftQuality({
    kind: 'x_post',
    body: 'Why do 90% of web apps rewrite auth, CRUD, and mobile tables from scratch?\nExtracting 23 Layer-1 packages cut our new app code from 2,400 lines to 55 lines.',
  });
  assert.equal(cleanDraft.ok, true);
  assert.ok(cleanDraft.score >= 80);

  const badShort = evaluateDraftQuality({
    kind: 'youtube_short',
    body: 'Short hook only.',
    mediaKind: 'broll_only',
    hasSpeech: false,
  });
  assert.equal(badShort.ok, false);
  assert.ok(badShort.flags.some((f) => /Silent B-roll/.test(f)));

  const vec = classifyEmotionVector('Actually turns out why this data experiment worked is surprising?');
  assert.equal(Object.values(vec).reduce((a, b) => a + b, 0), 100);

  const taste = scoreWithTasteProfile('Built a 10x deterministic Layer-1 engine with zero buzzwords', {
    targetEmotions: { curiosity: 40, awe: 40, satire: 20 },
    preferredTerms: ['deterministic', 'layer-1'],
    avoidedTerms: ['synergy'],
  });
  assert.ok(taste.score >= 70);
});
