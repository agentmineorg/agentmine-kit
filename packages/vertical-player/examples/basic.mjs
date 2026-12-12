import { computeDeckSyncAction } from '../src/index.mjs';

const gentleDrift = computeDeckSyncAction({
  masterTimeSec: 4.12,
  followerTimeSec: 4.0,
  followerDurationSec: 12.0,
});

const largeDrift = computeDeckSyncAction({
  masterTimeSec: 6.5,
  followerTimeSec: 4.0,
  followerDurationSec: 12.0,
});

console.log({
  gentleDriftAction: gentleDrift,
  largeDriftAction: largeDrift,
});
