import test from 'node:test';
import assert from 'node:assert/strict';
import {
  sanitizeSvgColor,
  renderSparklineSvg,
  renderBarTimelineSvg,
  renderScatterSvg,
  renderKpiRingSvg,
} from '../src/index.mjs';

test('ui-charts blocks SVG attribute XSS injection and clamps extreme/NaN dimensions', () => {
  assert.equal(sanitizeSvgColor('red" onload="alert(1)'), 'var(--accent)');
  assert.equal(sanitizeSvgColor('var(--ok)'), 'var(--ok)');
  assert.equal(sanitizeSvgColor('#1d9bf0'), '#1d9bf0');

  const spark = renderSparklineSvg([10, 20, 30], {
    width: NaN,
    height: -50,
    stroke: '" onclick="alert(1)',
    ariaLabel: '<script>evil</script>',
    showArea: true,
  });
  assert.equal(spark.includes('onclick='), false);
  assert.equal(spark.includes('<script>'), false);
  assert.ok(spark.includes('<polygon'));
});

test('ui-charts centers flat sparklines/scatter, supports negative bars, Pareto frontier, and semantic KPI rings', () => {
  const flat = renderSparklineSvg([5, 5, 5], { width: 100, height: 50 });
  assert.ok(flat.includes('25.0'), 'Flat sparkline should be vertically centered');

  const bars = renderBarTimelineSvg([
    { label: 'Jan', value: 20 },
    { label: 'Feb', value: -10 },
  ]);
  assert.ok(bars.includes('var(--danger)'));
  assert.ok(bars.includes('<line'));

  const scatter = renderScatterSvg(
    [
      { x: 1, y: 80, label: 'A', highlight: true },
      { x: 2, y: 95, label: 'B', highlight: true },
      { x: 3, y: 70, label: 'C' },
    ],
    { showFrontier: true, xLabel: 'Cost', yLabel: 'Elo' }
  );
  assert.ok(scatter.includes('stroke-dasharray="4 3"'));
  assert.ok(scatter.includes('Cost'));

  assert.ok(renderKpiRingSvg(92, { label: 'Health' }).includes('var(--ok)'));
  assert.ok(renderKpiRingSvg(25).includes('var(--danger)'));
});
