/**
 * @agentmine/ui-charts — Zero-Dependency Adaptive SVG Data Visualizations
 *
 * Extracted & generalized from cycle-options-studio (Payoff & Pareto Scatter SVG charts),
 * agentmine-transparencia (Monthly Timeline Bar Chart), and framework sparklines.
 * Uses CSS variables (--accent, --muted, --border, --ok, --danger) so every chart
 * renders crisply across Dark/Light mode and all 6 AgentMine skins.
 * Strictly sanitizes all colors, labels, and numeric dimensions against SVG/XSS injection.
 */

function esc(s) {
  return String(s ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

const SAFE_COLOR_RE = /^(?:var\(--[a-z0-9-]{1,40}\)|#[0-9a-f]{3,8}|rgba?\(\s*\d{1,3}\s*,\s*\d{1,3}\s*,\s*\d{1,3}(?:\s*,\s*(?:0|1|0?\.\d+))?\s*\)|currentColor|transparent|none)$/i;

export function sanitizeSvgColor(raw, fallback = 'var(--accent)') {
  const s = String(raw ?? '').trim();
  return SAFE_COLOR_RE.test(s) ? s : fallback;
}

function clampDim(val, fallback, min = 24, max = 2400) {
  const n = Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.round(n)));
}

export function renderSparklineSvg(
  values = [],
  {
    width = 240,
    height = 48,
    stroke = 'var(--accent)',
    showDot = true,
    showArea = false,
    responsive = false,
    ariaLabel = 'Trend sparkline',
  } = {}
) {
  const w = clampDim(width, 240, 40, 2000);
  const h = clampDim(height, 48, 20, 800);
  const safeStroke = sanitizeSvgColor(stroke, 'var(--accent)');
  const sizeAttrs = responsive ? `width="100%" style="max-width:${w}px;height:auto;display:block"` : `width="${w}" height="${h}"`;

  const nums = (Array.isArray(values) ? values : []).map((v) => Number(v)).filter((n) => Number.isFinite(n));
  if (nums.length < 2) {
    return `<svg ${sizeAttrs} viewBox="0 0 ${w} ${h}" role="img" aria-label="${esc(ariaLabel)}"><line x1="6" y1="${Math.round(h / 2)}" x2="${w - 6}" y2="${Math.round(h / 2)}" stroke="var(--border)" stroke-width="2" stroke-dasharray="4 4"/></svg>`;
  }

  const min = Math.min(...nums);
  const max = Math.max(...nums);
  const isFlat = Math.abs(max - min) < 1e-12;
  const span = isFlat ? 1 : max - min;
  const padX = 6;
  const padY = 6;
  const usableW = w - padX * 2;
  const usableH = h - padY * 2;

  const pts = nums.map((v, i) => ({
    x: padX + (i / (nums.length - 1)) * usableW,
    y: isFlat ? h / 2 : padY + usableH - ((v - min) / span) * usableH,
  }));
  const poly = pts.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ');
  const last = pts[pts.length - 1];
  const area = showArea
    ? `<polygon fill="${safeStroke}" fill-opacity="0.14" points="${padX},${(h - padY).toFixed(1)} ${poly} ${(w - padX).toFixed(1)},${(h - padY).toFixed(1)}"/>`
    : '';
  const dot = showDot ? `<circle cx="${last.x.toFixed(1)}" cy="${last.y.toFixed(1)}" r="3.2" fill="${safeStroke}"/>` : '';

  return `<svg ${sizeAttrs} viewBox="0 0 ${w} ${h}" role="img" aria-label="${esc(ariaLabel)}">${area}<polyline fill="none" stroke="${safeStroke}" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" points="${poly}"/>${dot}</svg>`;
}

export function renderBarTimelineSvg(
  items = [],
  {
    width = 320,
    height = 110,
    fill = 'var(--accent)',
    negativeFill = 'var(--danger)',
    maxBars = 24,
    responsive = false,
    ariaLabel = 'Timeline bar chart',
  } = {}
) {
  const w = clampDim(width, 320, 60, 2000);
  const h = clampDim(height, 110, 48, 800);
  const safeFill = sanitizeSvgColor(fill, 'var(--accent)');
  const safeNegFill = sanitizeSvgColor(negativeFill, 'var(--danger)');
  const sizeAttrs = responsive ? `width="100%" style="max-width:${w}px;height:auto;display:block"` : `width="${w}" height="${h}"`;

  const cap = Math.max(1, Math.min(120, Math.floor(Number(maxBars) || 24)));
  const list = Array.isArray(items) ? items.slice(-cap) : [];
  if (list.length === 0) {
    return `<svg ${sizeAttrs} viewBox="0 0 ${w} ${h}" role="img" aria-label="${esc(ariaLabel)}"></svg>`;
  }

  const values = list.map((d) => (Number.isFinite(Number(d?.value)) ? Number(d.value) : 0));
  const minVal = Math.min(0, ...values);
  const maxVal = Math.max(0, ...values);
  const span = Math.max(1e-9, maxVal - minVal);

  const padX = 8;
  const padTop = 10;
  const padBottom = 22;
  const plotH = h - padTop - padBottom;
  const zeroY = padTop + (maxVal / span) * plotH;
  const step = (w - padX * 2) / list.length;
  const barW = Math.max(4, step * 0.68);

  const baseline = `<line x1="${padX}" y1="${zeroY.toFixed(1)}" x2="${w - padX}" y2="${zeroY.toFixed(1)}" stroke="var(--border)" stroke-width="1"/>`;
  const bars = list.map((d, i) => {
    const val = values[i];
    const rawH = (Math.abs(val) / span) * plotH;
    const bh = Math.max(2, rawH);
    const x = padX + i * step + (step - barW) / 2;
    const y = val >= 0 ? zeroY - bh : zeroY;
    const color = val < 0 ? safeNegFill : safeFill;
    const label = d?.label
      ? `<text x="${(x + barW / 2).toFixed(1)}" y="${h - 5}" text-anchor="middle" font-size="9" fill="var(--muted)">${esc(String(d.label).slice(0, 6))}</text>`
      : '';
    return `<rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${barW.toFixed(1)}" height="${bh.toFixed(1)}" rx="3" fill="${color}"><title>${esc(d?.label || '')}: ${val}</title></rect>${label}`;
  });

  return `<svg ${sizeAttrs} viewBox="0 0 ${w} ${h}" role="img" aria-label="${esc(ariaLabel)}">${baseline}${bars.join('')}</svg>`;
}

export function renderScatterSvg(
  points = [],
  {
    width = 320,
    height = 140,
    showFrontier = false,
    xLabel = '',
    yLabel = '',
    responsive = false,
    ariaLabel = 'Pareto scatter plot',
  } = {}
) {
  const w = clampDim(width, 320, 80, 2000);
  const h = clampDim(height, 140, 60, 1000);
  const sizeAttrs = responsive ? `width="100%" style="max-width:${w}px;height:auto;display:block"` : `width="${w}" height="${h}"`;

  const pts = (Array.isArray(points) ? points : []).filter(
    (p) => p && Number.isFinite(Number(p.x)) && Number.isFinite(Number(p.y))
  );
  if (pts.length === 0) {
    return `<svg ${sizeAttrs} viewBox="0 0 ${w} ${h}" role="img" aria-label="${esc(ariaLabel)}"></svg>`;
  }

  const xs = pts.map((p) => Number(p.x));
  const ys = pts.map((p) => Number(p.y));
  const minX = Math.min(...xs);
  const maxX = Math.max(...xs);
  const minY = Math.min(...ys);
  const maxY = Math.max(...ys);
  const flatX = Math.abs(maxX - minX) < 1e-12;
  const flatY = Math.abs(maxY - minY) < 1e-12;
  const spanX = flatX ? 1 : maxX - minX;
  const spanY = flatY ? 1 : maxY - minY;
  const pad = 18;

  const toCoords = (p) => ({
    cx: flatX ? w / 2 : pad + ((Number(p.x) - minX) / spanX) * (w - pad * 2),
    cy: flatY ? h / 2 : h - pad - ((Number(p.y) - minY) / spanY) * (h - pad * 2),
  });

  let frontierSvg = '';
  if (showFrontier && pts.length >= 2) {
    // Upper-left Pareto frontier (lower X, higher Y)
    const sorted = [...pts].sort((a, b) => Number(a.x) - Number(b.x) || Number(b.y) - Number(a.y));
    const frontier = [];
    let bestY = -Infinity;
    for (const p of sorted) {
      if (Number(p.y) >= bestY) {
        bestY = Number(p.y);
        frontier.push(toCoords(p));
      }
    }
    if (frontier.length >= 2) {
      const fPoly = frontier.map((c) => `${c.cx.toFixed(1)},${c.cy.toFixed(1)}`).join(' ');
      frontierSvg = `<polyline fill="none" stroke="var(--ok)" stroke-width="1.6" stroke-dasharray="4 3" points="${fPoly}"/>`;
    }
  }

  const circles = pts.map((p) => {
    const { cx, cy } = toCoords(p);
    const color = p.highlight ? 'var(--ok)' : 'var(--accent)';
    const r = p.highlight ? 5.5 : 4;
    return `<circle cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="${r}" fill="${color}" fill-opacity="0.88"><title>${esc(p.label || '')} (${Number(p.x)}, ${Number(p.y)})</title></circle>`;
  });

  const xAxis = xLabel ? `<text x="${w / 2}" y="${h - 4}" text-anchor="middle" font-size="9" fill="var(--muted)">${esc(xLabel)}</text>` : '';
  const yAxis = yLabel ? `<text x="6" y="12" font-size="9" fill="var(--muted)">${esc(yLabel)}</text>` : '';

  return `<svg ${sizeAttrs} viewBox="0 0 ${w} ${h}" role="img" aria-label="${esc(ariaLabel)}"><rect x="${pad}" y="${pad}" width="${w - pad * 2}" height="${h - pad * 2}" fill="none" stroke="var(--border)" stroke-width="1"/>${frontierSvg}${circles.join('')}${xAxis}${yAxis}</svg>`;
}

export function renderKpiRingSvg(
  pct = 0,
  {
    size = 56,
    strokeWidth = 5,
    color = null,
    label = '',
    ariaLabel = 'Progress ring',
  } = {}
) {
  const s = clampDim(size, 56, 32, 320);
  const sw = Math.max(2, Math.min(Math.floor(s / 4), Number(strokeWidth) || 5));
  const clamped = Math.max(0, Math.min(100, Number(pct) || 0));
  const autoColor = clamped >= 80 ? 'var(--ok)' : clamped >= 50 ? 'var(--accent)' : 'var(--danger)';
  const ringColor = color ? sanitizeSvgColor(color, 'var(--accent)') : autoColor;
  const r = (s - sw) / 2;
  const circ = 2 * Math.PI * r;
  const offset = circ * (1 - clamped / 100);
  const fontSize = Math.max(10, Math.round(s * 0.21));
  const subText = label
    ? `<text x="50%" y="${Math.round(s * 0.72)}" text-anchor="middle" font-size="${Math.max(8, Math.round(s * 0.13))}" fill="var(--muted)">${esc(String(label).slice(0, 10))}</text>`
    : '';
  const mainY = label ? '47%' : '54%';

  return `<svg width="${s}" height="${s}" viewBox="0 0 ${s} ${s}" role="img" aria-label="${esc(ariaLabel)}"><circle cx="${s / 2}" cy="${s / 2}" r="${r.toFixed(1)}" fill="none" stroke="var(--border)" stroke-width="${sw}"/><circle cx="${s / 2}" cy="${s / 2}" r="${r.toFixed(1)}" fill="none" stroke="${ringColor}" stroke-width="${sw}" stroke-dasharray="${circ.toFixed(1)}" stroke-dashoffset="${offset.toFixed(1)}" stroke-linecap="round" transform="rotate(-90 ${s / 2} ${s / 2})"/><text x="50%" y="${mainY}" text-anchor="middle" font-size="${fontSize}" font-weight="700" fill="var(--text)">${Math.round(clamped)}%</text>${subText}</svg>`;
}
