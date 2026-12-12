import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildAssDocument,
  buildKineticCaptionChunks,
  createSceneCheckpointStore,
  evaluateMediaProbe,
  parseSilenceDetectLog,
  planSmartPaceTrim,
  solveCheapestClipDurations,
} from '../src/index.mjs';

test('media-kit generates 9:16 kinetic ASS captions and smart dead-air trims', () => {
  const chunks = buildKineticCaptionChunks('Layer one keeps costs zero on every single run', { durationSec: 9, wordsPerChunk: 3 });
  assert.equal(chunks.length, 3);
  const ass = buildAssDocument(chunks);
  assert.match(ass, /PlayResX: 1080/);
  assert.match(ass, /Dialogue: 0,0:00:00\.00,0:00:03\.00/);

  const silences = parseSilenceDetectLog('silence_start: 0.0\nsilence_end: 0.95\nsilence_start: 7.2\nsilence_end: 8.0\n');
  assert.equal(silences.length, 2);
  const trim = planSmartPaceTrim({ durationSec: 8.0, silenceRanges: silences });
  assert.ok(trim.startSec > 0.8);
  assert.ok(trim.endSec < 7.4);
  assert.ok(trim.trimmedSec > 1.3);
});

test('media-kit DP solver finds minimum-cost clip durations and Layer-1 QA catches silent B-roll', () => {
  const plan = solveCheapestClipDurations({
    targetDurationSec: 21,
    clipOptions: [
      { durationSec: 5, costUsd: 0.20 },
      { durationSec: 8, costUsd: 0.25 },
      { durationSec: 10, costUsd: 0.40 },
    ],
  });
  // 8s + 8s + 5s = 21s ($0.70) or 8s + 8s + 8s = 24s ($0.75) -> $0.70 wins!
  assert.equal(plan.totalDurationSec, 21);
  assert.equal(plan.totalCostUsd, 0.70);

  const bad = evaluateMediaProbe({ durationSec: 12, width: 1920, height: 1080, hasAudio: false });
  assert.equal(bad.ok, false);
  assert.ok(bad.issues.some((i) => i.code === 'SILENT_BROLL_ONLY'));
  assert.ok(bad.issues.some((i) => i.code === 'WRONG_ASPECT_RATIO'));

  const good = evaluateMediaProbe({ durationSec: 20, width: 1080, height: 1920, hasAudio: true, hasSpeech: true });
  assert.equal(good.ok, true);

  const ckpt = createSceneCheckpointStore();
  ckpt.save('job_1', 0, { clipPath: '/tmp/c0.mp4', status: 'done' });
  assert.equal(ckpt.load('job_1').scenes['0'].status, 'done');
});
