import {
  normalizePrefs,
  svgIcon,
  SKIN_META,
  evaluateHandSwipe,
  createScrollChromeController,
} from '../src/index.mjs';

const prefs = normalizePrefs({ skin: 'google', theme: 'light', hand: 'left' });
const swipe = evaluateHandSwipe({ dx: 95, dy: 8, elapsedMs: 180 });
const scrollCtrl = createScrollChromeController();
const down = scrollCtrl.update(320);
const up = scrollCtrl.update(180);

console.log({
  normalizedPrefs: prefs,
  availableSkins: Object.keys(SKIN_META),
  swipeDirection: swipe.hand,
  scrollDownHidden: down.hidden,
  scrollUpRevealed: !up.hidden,
  hasSvgIcon: svgIcon('settings').startsWith('<svg'),
});
