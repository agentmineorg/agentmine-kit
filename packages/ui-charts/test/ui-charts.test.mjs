import test from 'node:test';
import assert from 'node:assert/strict';
import {
  renderBarTimelineSvg,
  renderKpiRingSvg,
  renderScatterSvg,
  renderSparklineSvg,
} from '../src/index.mjs';

test('ui-charts renders adaptive zero-dependency SVGs with CSS theme tokens', () => {
  const spark = renderSparklineSvg([100, 350, 900, 2400]);
  assert.match(spark, /<polyline/);
  assert.match(spark, /var\(--accent\)/);

  const bars = renderBarTimelineSvg([
    { label: 'Oct', value: 120 },
    { label: 'Nov', value: 240 },
    { label: 'Dec', value: 380 },
  ]);
  assert.match(bars, /<rect/);
  assert.match(bars, /Dec/);

  const scatter = renderScatterSvg([
    { x: 0.1, y: 1365, label: 'Gemini Flash Lite', highlight: true },
    { x: 1.25, y: 1455, label: 'Gemini Pro' },
  ]);
  assert.match(scatter, /<circle/);
  assert.match(scatter, /var\(--ok\)/);

  const ring = renderKpiRingSvg(94);
  assert.match(ring, /94%/);
});
