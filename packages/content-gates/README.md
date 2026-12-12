# @agentmine/content-gates

> Zero-dependency Layer-1 ($0) content quality, anti-slop buzzword detector, 6-axis emotion classifier, source-misuse & impersonation guard, spoken-script pacing evaluator, and creator taste scorer.

- **Layer:** `L1 ($0 tokens)` · **Zero external runtime dependencies**
- **Source:** 1 file(s), 298 LOC · **Tests:** 2 test suite(s), 96 LOC
- **Entry:** `./src/index.mjs`

## Quick Start (Runnable Example)

Run directly from this package directory:

```bash
node packages/content-gates/examples/basic.mjs
```

```js
import {
  evaluateDraftQuality,
  scoreWithTasteProfile,
  detectSourceMisuse,
} from '@agentmine/content-gates';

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
```

## Exported API (10)

| Export | Type |
|---|---|
| `DEFAULT_SLOP_PHRASES` | array constant |
| `EMOTION_KEYS` | array constant |
| `classifyEmotionVector` | function |
| `detectAiSlop` | function |
| `detectSourceMisuse` | function |
| `evaluateDraftQuality` | function |
| `extractSpokenScript` | function |
| `getDominantEmotion` | function |
| `normalizeEmotionVector` | function |
| `scoreWithTasteProfile` | function |

## Testing

```bash
node --test packages/content-gates/test/*.test.mjs
```
