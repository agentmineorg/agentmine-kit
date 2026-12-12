import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  formatAssTimestamp,
  sanitizeAssText,
  buildKineticCaptionChunks,
  buildAssDocument,
  solveCheapestClipDurations,
  evaluateMediaProbe,
  createSceneCheckpointStore,
} from '../src/index.mjs';

test('media-kit guards against wordsPerChunk<=0 infinite loop, ASS injection, and timestamp carry bugs', () => {
  // Previously caused an infinite loop!
  const chunks = buildKineticCaptionChunks('one two three four', { wordsPerChunk: 0, durationSec: 4 });
  assert.equal(chunks.length, 2); // defaults safely to 3 words per chunk

  // Centisecond carry: 59.999s -> 0:01:00.00
  assert.equal(formatAssTimestamp(59.999), '0:01:00.00');
  assert.equal(formatAssTimestamp(-5), '0:00:00.00');

  // ASS override injection stripped
  assert.equal(sanitizeAssText('{\\an8}Hello\nWorld'), '\\an8Hello\\NWorld');
  const ass = buildAssDocument([{ startSec: 0, endSec: 2, text: '{\\b1}Injected' }]);
  assert.equal(ass.includes('{\\b1}'), false);
});

test('media-kit evaluates 16:9, 1:1, maxDurationSec, resolution, FPS, and DP maxClips', () => {
  const badShort = evaluateMediaProbe(
    { durationSec: 75, width: 540, height: 960, fps: 20, hasAudio: true, hasSpeech: true },
    { expectedAspect: '9:16', maxDurationSec: 60, minHeight: 1080, minFps: 24 }
  );
  assert.equal(badShort.ok, false);
  const codes = badShort.issues.map((i) => i.code);
  assert.ok(codes.includes('TOO_LONG'));
  assert.ok(codes.includes('LOW_RESOLUTION'));
  assert.ok(codes.includes('LOW_FPS'));

  assert.equal(evaluateMediaProbe({ durationSec: 10, width: 1920, height: 1080, hasAudio: true }, { expectedAspect: '16:9' }).ok, true);
  assert.equal(evaluateMediaProbe({ durationSec: 10, width: 1080, height: 1080, hasAudio: true }, { expectedAspect: '1:1' }).ok, true);

  const solved = solveCheapestClipDurations({
    targetDurationSec: 20,
    maxClips: 3,
    clipOptions: [
      { durationSec: 5, costUsd: 0.1 },
      { durationSec: 10, costUsd: 0.25 },
    ],
  });
  assert.ok(solved.clips.length <= 3);
  assert.equal(solved.totalDurationSec, 20);
});

test('createSceneCheckpointStore persists atomically, lists completed scenes, and clears cleanly', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'am-media-'));
  try {
    const store = createSceneCheckpointStore({ dirPath: dir });
    store.save('job-1', 2, { clip: 's2.mp4' });
    store.save('job-1', 0, { clip: 's0.mp4' });
    assert.deepEqual(store.listCompletedScenes('job-1'), ['0', '2']);
    store.clear('job-1');
    assert.deepEqual(store.listCompletedScenes('job-1'), []);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
