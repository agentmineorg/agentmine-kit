# @agentmine/ui-shell

> Zero-dependency Layer-1 adaptive UI shell: Dark/Light mode, 6 familiar skins (X, TikTok, Google, Reddit, Facebook, Microsoft), Left/Right thumb-arc handedness with bottom-bar swipe gesture, scroll-aware auto-hiding chrome, and monochrome SVG icons.

- **Layer:** `L1 ($0 tokens)` · **Zero external runtime dependencies**
- **Source:** 4 file(s), 942 LOC · **Tests:** 1 test suite(s), 78 LOC
- **Entry:** `./src/index.mjs`

## Quick Start (Runnable Example)

Run directly from this package directory:

```bash
node packages/ui-shell/examples/basic.mjs
```

```js
import {
  normalizePrefs,
  svgIcon,
  SKIN_META,
  evaluateHandSwipe,
  createScrollChromeController,
} from '@agentmine/ui-shell';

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
```

## Exported API (18)

| Export | Type |
|---|---|
| `DEFAULT_PREFS` | object constant |
| `ICON_PATHS` | object constant |
| `SKIN_META` | array constant |
| `UI_COOKIE_NAME` | string |
| `VALID_HANDS` | array constant |
| `VALID_SKINS` | array constant |
| `VALID_THEMES` | array constant |
| `applyUiPrefs` | function |
| `attachHandSwipeGesture` | function |
| `attachScrollChrome` | function |
| `buildUiQueryParam` | function |
| `createScrollChromeController` | function |
| `evaluateHandSwipe` | function |
| `loadUiPrefs` | function |
| `normalizePrefs` | function |
| `saveUiPrefs` | function |
| `svgIcon` | function |
| `wireUiShell` | function |

## Testing

```bash
node --test packages/ui-shell/test/*.test.mjs
```
