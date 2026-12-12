import {
  buildKineticCaptionChunks,
  buildAssDocument,
  solveCheapestClipDurations,
  evaluateMediaProbe,
} from '../src/index.mjs';

const chunks = buildKineticCaptionChunks('Build faster apps with Layer 1 primitives today.', {
  durationSec: 6,
  wordsPerChunk: 3,
});
const ass = buildAssDocument(chunks);

const clipPlan = solveCheapestClipDurations({
  targetDurationSec: 24,
  clipOptions: [
    { durationSec: 5, costUsd: 0.25, label: '5s' },
    { durationSec: 8, costUsd: 0.35, label: '8s' },
  ],
});

const qa = evaluateMediaProbe({
  durationSec: 24,
  width: 1080,
  height: 1920,
  fps: 30,
  hasAudio: true,
  hasSpeech: true,
});

console.log({
  captionChunks: chunks.length,
  assLines: ass.split('\n').length,
  cheapestPlanCostUsd: clipPlan.totalCostUsd,
  mediaQaOk: qa.ok,
});
