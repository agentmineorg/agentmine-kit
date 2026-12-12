import {
  evaluateFounderInvariants,
  computeContrastRatio,
  parseViewport,
} from '../src/index.mjs';

const viewport = parseViewport('390x844');
const contrast = computeContrastRatio('rgb(255, 255, 255)', 'rgb(15, 20, 25)');
const report = evaluateFounderInvariants({
  viewport,
  topBarHeight: 44,
  horizontalOverflowPx: 0,
  wrappedNavCount: 0,
  bottomNavInThumbZone: true,
  subtabsInThumbZone: true,
  scrollRevealWorks: true,
  consoleErrors: [],
  pageErrors: [],
  faviconLoaded: true,
  rawJsonDumps: 0,
  doubleEscapedEntities: 0,
  overflowingPills: 0,
});

console.log({
  viewport,
  contrastRatio: Number(contrast.toFixed(2)),
  passed: report.passed,
  passedChecks: report.checks.filter((c) => c.pass).length,
});
