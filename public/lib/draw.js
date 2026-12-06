// Draws a chart spec onto a 2D canvas. Used twice: to render the synthetic
// "source" charts (two visual styles, so the model sees variety) and to replot
// whatever the model read, in one fixed style, next to the original.
import { niceTicks, fmt } from './core.js';

// Colour values live here because canvas cannot read CSS variables cheaply;
// they mirror the series tokens in styles.css.
const STYLES = {
  ledger: { bg: '#ffffff', ink: '#2f3437', muted: '#787774', grid: '#e6e4df', font: 'Georgia, serif', colors: ['#1f6c9f', '#c0763a', '#5a8a5e'], gridDash: [] },
  press: { bg: '#fbfbfa', ink: '#222222', muted: '#6b6b6b', grid: '#d9d9d9', font: '"Helvetica Neue", Arial, sans-serif', colors: ['#2f3437', '#b84a3e', '#8a8f2f'], gridDash: [4, 4] },
  replot: { bg: '#ffffff', ink: '#2f3437', muted: '#787774', grid: '#eaeaea', font: '"Segoe UI", "Helvetica Neue", Arial, sans-serif', colors: ['#2f3437', '#1f6c9f', '#956400', '#346538', '#9f2f2d', '#6b5b95', '#787774', '#0f766e'], gridDash: [] },
};

export function drawChart(canvas, spec, { style = 'replot', showLabels = false, subtitle = '' } = {}) {
  const s = STYLES[style] || STYLES.replot;
  const ctx = canvas.getContext('2d');
  const W = canvas.width;
  const H = canvas.height;
  const k = W / 960; // all sizes are designed for a 960 px wide canvas
  ctx.save();
  ctx.fillStyle = s.bg;
  ctx.fillRect(0, 0, W, H);

  const values = spec.series.flatMap((x) => x.values).filter((v) => v !== null && Number.isFinite(v));
  const type = spec.chart_type === 'line' || spec.chart_type === 'scatter' ? 'line' : 'bar';
  const dataMin = values.length ? Math.min(...values) : 0;
  const vmax = Math.max(1, ...values);
  // Bars start at zero; lines may start above it, as many real line charts do.
  const base = type === 'line' && dataMin > 0 ? dataMin * 0.8 : Math.min(0, dataMin);
  const { lo: yLo, hi, ticks } = niceTicks(base, vmax, 5);

  const pad = { l: 86 * k, r: 28 * k, t: (subtitle ? 92 : 72) * k, b: 78 * k };
  if (spec.series.length > 1) pad.t += 26 * k;
  const pw = W - pad.l - pad.r;
  const ph = H - pad.t - pad.b;
  const y = (v) => pad.t + ph - ((v - yLo) / (hi - yLo)) * ph;

  // Title, subtitle
  ctx.fillStyle = s.ink;
  ctx.font = `600 ${24 * k}px ${s.font}`;
  ctx.textBaseline = 'alphabetic';
  ctx.textAlign = 'left';
  ctx.fillText(spec.title || 'Untitled chart', pad.l, 40 * k);
  if (subtitle) {
    ctx.fillStyle = s.muted;
    ctx.font = `${15 * k}px ${s.font}`;
    ctx.fillText(subtitle, pad.l, 64 * k);
  }

  // Legend
  if (spec.series.length > 1) {
    let lx = pad.l;
    const ly = pad.t - 22 * k;
    ctx.font = `${15 * k}px ${s.font}`;
    spec.series.forEach((ser, i) => {
      ctx.fillStyle = s.colors[i % s.colors.length];
      ctx.fillRect(lx, ly - 11 * k, 14 * k, 14 * k);
      ctx.fillStyle = s.ink;
      ctx.fillText(ser.name, lx + 20 * k, ly + 1 * k);
      lx += ctx.measureText(ser.name).width + 48 * k;
    });
  }

  // Grid + y ticks
  ctx.font = `${14 * k}px ${s.font}`;
  ctx.textAlign = 'right';
  ctx.textBaseline = 'middle';
  ctx.strokeStyle = s.grid;
  ctx.lineWidth = 1;
  ctx.setLineDash(s.gridDash.map((d) => d * k));
  for (const t of ticks) {
    if (t < yLo - 1e-9 || t > hi + 1e-9) continue;
    const yy = Math.round(y(t)) + 0.5;
    ctx.beginPath();
    ctx.moveTo(pad.l, yy);
    ctx.lineTo(pad.l + pw, yy);
    ctx.stroke();
    ctx.fillStyle = s.muted;
    ctx.fillText(fmt(t), pad.l - 10 * k, yy);
  }
  ctx.setLineDash([]);

  // Axis labels
  ctx.fillStyle = s.muted;
  ctx.font = `${15 * k}px ${s.font}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'alphabetic';
  if (spec.x_label) ctx.fillText(spec.x_label, pad.l + pw / 2, H - 16 * k);
  if (spec.y_label) {
    ctx.save();
    ctx.translate(22 * k, pad.t + ph / 2);
    ctx.rotate(-Math.PI / 2);
    ctx.fillText(spec.y_label, 0, 0);
    ctx.restore();
  }

  // Data
  const n = spec.categories.length;
  const band = pw / n;
  const valueLabel = (txt, xx, yy) => {
    ctx.fillStyle = s.ink;
    ctx.font = `600 ${13 * k}px ${s.font}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'bottom';
    ctx.fillText(txt, xx, yy - 4 * k);
  };
  if (type === 'bar') {
    const m = spec.series.length;
    const inner = band * 0.72;
    const bw = inner / m;
    spec.series.forEach((ser, si) => {
      ser.values.forEach((v, ci) => {
        if (v === null) return;
        const x0 = pad.l + ci * band + (band - inner) / 2 + si * bw;
        const top = y(Math.max(v, 0));
        const bottom = y(Math.min(v, 0));
        ctx.fillStyle = s.colors[si % s.colors.length];
        ctx.fillRect(x0 + 1 * k, top, bw - 2 * k, Math.max(1, bottom - top));
        if (showLabels) valueLabel(fmt(v), x0 + bw / 2, top);
      });
    });
  } else {
    spec.series.forEach((ser, si) => {
      const col = s.colors[si % s.colors.length];
      ctx.strokeStyle = col;
      ctx.lineWidth = 3 * k;
      ctx.beginPath();
      let started = false;
      ser.values.forEach((v, ci) => {
        if (v === null) { started = false; return; }
        const xx = pad.l + ci * band + band / 2;
        if (!started) ctx.moveTo(xx, y(v)); else ctx.lineTo(xx, y(v));
        started = true;
      });
      ctx.stroke();
      ser.values.forEach((v, ci) => {
        if (v === null) return;
        const xx = pad.l + ci * band + band / 2;
        ctx.fillStyle = s.bg;
        ctx.beginPath();
        ctx.arc(xx, y(v), 5 * k, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = col;
        ctx.lineWidth = 2.5 * k;
        ctx.stroke();
        if (showLabels) valueLabel(fmt(v), xx, y(v) - 4 * k);
      });
    });
  }

  // Baseline + category labels
  ctx.strokeStyle = s.ink;
  ctx.lineWidth = 1.5 * k;
  ctx.beginPath();
  ctx.moveTo(pad.l, Math.round(y(Math.max(yLo, 0))) + 0.5);
  ctx.lineTo(pad.l + pw, Math.round(y(Math.max(yLo, 0))) + 0.5);
  ctx.stroke();
  ctx.fillStyle = s.ink;
  ctx.font = `${14 * k}px ${s.font}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  spec.categories.forEach((c, i) => {
    let label = String(c);
    while (label.length > 3 && ctx.measureText(label).width > band - 6 * k) label = `${label.slice(0, -2)}…`;
    ctx.fillText(label, pad.l + i * band + band / 2, pad.t + ph + 10 * k);
  });
  ctx.restore();
}

export const SOURCE_SUBTITLE = 'Synthetic sample data';
