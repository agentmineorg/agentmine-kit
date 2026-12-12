import {
  renderSparklineSvg,
  renderBarTimelineSvg,
  renderScatterSvg,
  renderKpiRingSvg,
} from '../src/index.mjs';

const spark = renderSparklineSvg([12, 18, 15, 27, 42, 65], { showArea: true });
const bars = renderBarTimelineSvg([
  { label: 'Mon', value: 14 },
  { label: 'Tue', value: 28 },
  { label: 'Wed', value: 41 },
]);
const scatter = renderScatterSvg(
  [
    { x: 0.2, y: 1365, label: 'Flash Lite', highlight: true },
    { x: 3.1, y: 1455, label: 'Pro', highlight: true },
  ],
  { showFrontier: true, xLabel: 'Cost', yLabel: 'Elo' }
);
const ring = renderKpiRingSvg(94, { label: 'L1 $0' });

console.log({
  sparkBytes: spark.length,
  barsBytes: bars.length,
  scatterBytes: scatter.length,
  ringBytes: ring.length,
});
