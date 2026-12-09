import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { computeDeckSyncAction } from '../src/index.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));

test('computeDeckSyncAction keeps sub-frame lock via P-controller and holds shorter tracks at loop end', () => {
  assert.equal(
    computeDeckSyncAction({ masterTime: 3.0, masterPaused: false, trackTime: 3.005, trackDuration: 10.4 }).action,
    'locked'
  );

  const nudge = computeDeckSyncAction({ masterTime: 3.1, masterPaused: false, trackTime: 3.0, trackDuration: 10.4 });
  assert.equal(nudge.action, 'nudge_rate');
  assert.ok(nudge.playbackRate > 1.0 && nudge.playbackRate <= 1.12);

  const hard = computeDeckSyncAction({ masterTime: 5.0, masterPaused: false, trackTime: 3.0, trackDuration: 10.4 });
  assert.equal(hard.action, 'hard_seek');
  assert.equal(hard.targetTime, 5.0);

  const endHold = computeDeckSyncAction({ masterTime: 10.2, masterPaused: false, trackTime: 9.95, trackDuration: 10.0 });
  assert.equal(endHold.action, 'hold_end_frame');

  const paused = computeDeckSyncAction({ masterTime: 4.5, masterPaused: true, trackTime: 4.1, trackDuration: 10.0 });
  assert.equal(paused.action, 'pause_and_seek');
  assert.equal(paused.targetTime, 4.5);
});

test('vertical-player.css enforces zero Firefox Android tap-highlight trap and modal video isolation', () => {
  const css = fs.readFileSync(path.join(HERE, '..', 'src', 'vertical-player.css'), 'utf8');
  const stripped = css.replace(/\/\*[\s\S]*?\*\//g, '');
  assert.match(stripped, /-webkit-tap-highlight-color:\s*transparent/);
  assert.doesNotMatch(stripped, /\.vp-stage\s*\{[^}]*cursor:\s*pointer/);
  assert.match(stripped, /body\.vp-modal-open \.vp-video/);
  assert.match(stripped, /::-moz-range-thumb/);
});
