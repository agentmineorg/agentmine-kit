/**
 * @agentmine/ui-charts — Zero-Dependency Adaptive SVG Data Visualizations
 *
 * Extracted & generalized from cycle-options-studio (Payoff & Pareto Scatter SVG charts),
 * agentmine-transparencia (Monthly Timeline Bar Chart), and framework sparklines.
 * Uses CSS variables (--accent, --muted, --border, --ok, --danger) so every chart
 * renders crisply across Dark/Light mode and all 6 AgentMine skins.
 */

function esc(s) {
  return String(s ?? '').replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');
}

export function renderSparklineSvg(values = [], { width = 240, height = 48, stroke = 'var(--accent)', showDot = true, ariaLabel = 'Trend sparkline' } = {}) {
  const nums = (values || []).map((v) => Number(v)).filter((n) => Number.isFinite(n));
  if (nums.length < 2) {
    return `<svg width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" role="img" aria-label="${esc(ariaLabel)}"><line x1="6" y1="${height - 10}" x2="${width - 6}" y2="${height - 10}" stroke="var(--border)" stroke-width="2" stroke-dasharray="4 4"/></svg>`;
  }
  const min = Math.min(...nums);
  const max = Math.max(...nums);
  const span = Math.max(1e-9, max - min);
  const padX = 6;
  const padY = 6;
  const usableW = width - padX * 2;
  const usableH = height - padY * 2;

  const pts = nums.map((v, i) => ({
    x: padX + (i / (nums.length - 1)) * usableW,
    y: padY + usableH - ((v - min) / span) * usableH,
  }));
  const poly = pts.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ');
  const last = pts[pts.length - 1];
  const dot = showDot ? `<circle cx="${last.x.toFixed(1)}" cy="${last.y.toFixed(1)}" r="3.2" fill="${stroke}"/>` : '';

  return `<svg width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" role="img" aria-label="${esc(ariaLabel)}"><polyline fill="none" stroke="${stroke}" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" points="${poly}"/>${dot}</svg>`;
}

export function renderBarTimelineSvg(items = [], { width = 320, height = 110, fill = 'var(--accent)', ariaLabel = 'Timeline bar chart' } = {}) {
  const list = Array.isArray(items) ? items.slice(-24) : [];
  if (list.length === 0) {
    return `<svg width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" role="img" aria-label="${esc(ariaLabel)}"></svg>`;
  }
  const maxVal = Math.max(1, ...list.map((d) => Math.max(0, Number(d.value || 0))));
  const padX = 8;
  const padTop = 10;
  const padBottom = 22;
  const plotH = height - padTop - padBottom;
  const step = (width - padX * 2) / list.length;
  const barW = Math.max(4, step * 0.68);

  const bars = list.map((d, i) => {
    const val = Math.max(0, Number(d.value || 0));
    const bh = Math.max(2, (val / maxVal) * plotH);
    const x = padX + i * step + (step - barW) / 2;
    const y = padTop + plotH - bh;
    const label = d.label ? `<text x="${(x + barW / 2).toFixed(1)}" y="${height - 5}" text-anchor="middle" font-size="9" fill="var(--muted)">${esc(String(d.label).slice(0, 6))}</text>` : '';
    return `<rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${barW.toFixed(1)}" height="${bh.toFixed(1)}" rx="3" fill="${fill}"><title>${esc(d.label || '')}: ${val}</title></rect>${label}`;
  });

  return `<svg width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" role="img" aria-label="${esc(ariaLabel)}">${bars.join('')}</svg>`;
}

export function renderScatterSvg(points = [], { width = 320, height = 140, ariaLabel = 'Pareto scatter plot' } = {}) {
  const pts = (points || []).filter((p) => Number.isFinite(Number(p.x)) && Number.isFinite(Number(p.y)));
  if (pts.length === 0) {
    return `<svg width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" role="img" aria-label="${esc(ariaLabel)}"></svg>`;
  }
  const xs = pts.map((p) => Number(p.x));
  const ys = pts.map((p) => Number(p.y));
  const minX = Math.min(...xs);
  const maxX = Math.max(...xs);
  const minY = Math.min(...ys);
  const maxY = Math.max(...ys);
  const spanX = Math.max(1e-9, maxX - minX);
  const spanY = Math.max(1e-9, maxY - minY);
  const pad = 16;

  const circles = pts.map((p) => {
    const cx = pad + ((Number(p.x) - minX) / spanX) * (width - pad * 2);
    const cy = height - pad - ((Number(p.y) - minY) / spanY) * (height - pad * 2);
    const color = p.highlight ? 'var(--ok)' : 'var(--accent)';
    const r = p.highlight ? 5.5 : 4;
    return `<circle cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="${r}" fill="${color}" fill-opacity="0.85"><title>${esc(p.label || '')} (${p.x}, ${p.y})</title></circle>`;
  });

  return `<svg width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" role="img" aria-label="${esc(ariaLabel)}"><rect x="${pad}" y="${pad}" width="${width - pad * 2}" height="${height - pad * 2}" fill="none" stroke="var(--border)" stroke-width="1"/>${circles.join('')}</svg>`;
}

export function renderKpiRingSvg(pct = 0, { size = 56, strokeWidth = 5, ariaLabel = 'Progress ring' } = {}) {
  const clamped = Math.max(0, Math.min(100, Number(pct) || 0));
  const r = (size - strokeWidth) / 2;
  const circ = 2 * Math.PI * r;
  const offset = circ * (1 - clamped / 100);
  return `<svg width="${size}" height="${size}" viewBox="0 0 ${size} ${size}" role="img" aria-label="${esc(ariaLabel)}"><circle cx="${size / 2}" cy="${size / 2}" r="${r.toFixed(1)}" fill="none" stroke="var(--border)" stroke-width="${strokeWidth}"/><circle cx="${size / 2}" cy="${size / 2}" r="${r.toFixed(1)}" fill="none" stroke="var(--accent)" stroke-width="${strokeWidth}" stroke-dasharray="${circ.toFixed(1)}" stroke-dashoffset="${offset.toFixed(1)}" stroke-linecap="round" transform="rotate(-90 ${size / 2} ${size / 2})"/><text x="50%" y="54%" text-anchor="middle" font-size="12" font-weight="700" fill="var(--text)">${Math.round(clamped)}%</text></svg>`;
}
