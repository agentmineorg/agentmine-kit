import {
  evaluateDraftQuality,
  scoreWithTasteProfile,
  detectSourceMisuse,
} from '../src/index.mjs';

const draft = {
  kind: 'x_post',
  hook: 'We cut app boilerplate from 2,400 lines to 55 lines.',
  body: 'Why do teams keep rewriting auth, SQLite CRUD, and mobile skins for every new app?\nWe extracted 23 zero-dependency Layer-1 packages so new apps ship in minutes.',
};

const quality = evaluateDraftQuality(draft);
const taste = scoreWithTasteProfile(draft.body, {
  targetEmotions: { curiosity: 50, awe: 30, empathy: 20 },
  preferredTerms: ['layer-1', 'zero-dependency'],
  avoidedTerms: ['synergy'],
});
const misuse = detectSourceMisuse({
  draftText: draft.body,
  sourceText: 'Completely unrelated article about espresso extraction temperatures.',
});

console.log({
  ok: quality.ok,
  score: quality.score,
  dominantEmotion: quality.dominantEmotion,
  tasteAlignment: taste.score,
  misuse: misuse.misuse,
});
