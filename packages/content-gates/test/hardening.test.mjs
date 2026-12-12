import test from 'node:test';
import assert from 'node:assert/strict';
import {
  detectAiSlop,
  detectSourceMisuse,
  evaluateDraftQuality,
  extractSpokenScript,
} from '../src/index.mjs';

test('content-gates detects Unicode verbatim copies, word-boundary AI slop, hashtag spam, and ALL-CAPS shouting', () => {
  // Deduplicated word-boundary matching
  const slop = detectAiSlop('This is a cutting-edge testament to our revolutionary game-changer.', ['cutting-edge']);
  assert.deepEqual(slop.sort(), ['cutting-edge', 'game-changer', 'revolutionary', 'testament to']);

  // Unicode Spanish verbatim copy detection
  const misuse = detectSourceMisuse({
    sourceText: 'La configuración rápida del servidor permitió ahorrar muchísimos dólares este año.',
    draftText: 'Hoy aprendí que la configuración rápida del servidor permitió ahorrar muchísimos dólares en producción.',
    minVerbatimWords: 7,
  });
  assert.equal(misuse.misuse, true);
  assert.ok(misuse.verbatimMatch.includes('configuración rápida'));

  // Hashtag spam + ALL-CAPS penalties
  const noisy = evaluateDraftQuality({
    kind: 'x_post',
    body: 'STOP EVERYTHING RIGHT NOW THIS IS CRAZY INSANE NEWS FOR EVERYONE #ai #tech #dev #saas #growth #startup',
  });
  assert.equal(noisy.ok, false);
  assert.ok(noisy.flags.some((f) => f.includes('hashtag spam')));
  assert.ok(noisy.flags.some((f) => f.includes('ALL-CAPS')));
});

test('extractSpokenScript strips camera/sfx/music/b-roll stage directions cleanly', () => {
  const script = extractSpokenScript(`
    [0:00-0:04]
    Camera: push in slow
    SFX: whoosh
    Music: lo-fi beat
    "Most founders waste $2,000 a month on uncached LLM calls."
    B-roll: terminal logs
    Here is how Layer-1 distillation drops that bill to zero.
  `);
  assert.equal(
    script,
    'Most founders waste $2,000 a month on uncached LLM calls. Here is how Layer-1 distillation drops that bill to zero.'
  );
});
