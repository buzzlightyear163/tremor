// Shareable "quake report" card, drawn on a canvas (1200x675, X-friendly 16:9).
import { levelFor, ratioFromMag } from './engine.js';
import { CONFIG } from './config.js';

const PAPER = '#F3ECDA', INK = '#16120E', HOT = '#E5391A';
const GM = 'rgba(214,74,44,0.16)', GM2 = 'rgba(214,74,44,0.34)';

export async function renderCard(q) {
  try {
    await Promise.all([
      document.fonts.load('800 100px "Archivo"'),
      document.fonts.load('400 20px "IBM Plex Mono"'),
      document.fonts.load('600 20px "IBM Plex Mono"'),
      document.fonts.load('italic 400 40px "Instrument Serif"'),
    ]);
  } catch { /* fall back to system fonts */ }

  const W = 1200, H = 675;
  const c = document.createElement('canvas');
  c.width = W; c.height = H;
  const x = c.getContext('2d');

  x.fillStyle = PAPER; x.fillRect(0, 0, W, H);
  for (let gx = 0; gx <= W; gx += 20) { x.strokeStyle = gx % 100 === 0 ? GM2 : GM; x.lineWidth = 1; x.beginPath(); x.moveTo(gx + 0.5, 0); x.lineTo(gx + 0.5, H); x.stroke(); }
  for (let gy = 0; gy <= H; gy += 20) { x.strokeStyle = gy % 100 === 0 ? GM2 : GM; x.beginPath(); x.moveTo(0, gy + 0.5); x.lineTo(W, gy + 0.5); x.stroke(); }

  // frame
  x.strokeStyle = INK; x.lineWidth = 3; x.strokeRect(24, 24, W - 48, H - 48);

  // header
  drawMark(x, 54, 50, 44);
  x.fillStyle = INK;
  x.font = '800 34px "Archivo", Arial Black, sans-serif';
  x.fillText('TREMOR', 110, 84);
  x.font = '500 15px "IBM Plex Mono", monospace';
  x.globalAlpha = 0.7;
  x.fillText('QUAKE REPORT · SOLANA TRENCHES', 112, 106);
  x.globalAlpha = 1;

  const d = new Date(q.start);
  const stamp = d.toISOString().replace('T', ' ').slice(0, 19) + ' UTC';
  x.font = '500 17px "IBM Plex Mono", monospace';
  x.textAlign = 'right';
  x.fillText(stamp, W - 56, 76);
  x.textAlign = 'left';

  if (q.mode !== 'live') {
    x.fillStyle = HOT;
    x.fillRect(W - 56 - 176, 92, 176, 30);
    x.fillStyle = PAPER;
    x.font = '600 15px "IBM Plex Mono", monospace';
    x.textAlign = 'center';
    x.fillText('SIMULATION', W - 56 - 88, 113);
    x.textAlign = 'left';
  }

  // magnitude
  const lvl = levelFor(q.peak);
  x.fillStyle = HOT;
  x.font = '800 150px "Archivo", Arial Black, sans-serif';
  x.fillText('M', 56, 340);
  const mw = x.measureText('M').width;
  x.fillStyle = INK;
  x.font = '800 300px "Archivo", Arial Black, sans-serif';
  x.fillText(q.peak.toFixed(1), 56 + mw + 14, 380);
  x.font = 'italic 400 44px "Instrument Serif", Georgia, serif';
  x.fillText(`${lvl.name} — ${lvl.line}`, 60, 440);

  // stats
  const rows = [
    ['PEAK LAUNCH RATE', `${q.peakL}/min`],
    ['FRESH-COIN FLOW', `${q.peakV} SOL/min`],
    ['VS 30-MIN BASELINE', `×${ratioFromMag(q.peak).toFixed(1)}`],
    ['DURATION', fmtDur(q.dur)],
  ];
  let ry = 170;
  for (const [k, v] of rows) {
    x.fillStyle = INK; x.globalAlpha = 0.6;
    x.font = '500 14px "IBM Plex Mono", monospace';
    x.fillText(k, 760, ry);
    x.globalAlpha = 1;
    x.font = '600 40px "IBM Plex Mono", monospace';
    x.fillText(v, 760, ry + 40);
    x.strokeStyle = 'rgba(22,18,14,0.25)'; x.lineWidth = 1;
    x.beginPath(); x.moveTo(760, ry + 58); x.lineTo(W - 56, ry + 58); x.stroke();
    ry += 86;
  }

  // mini trace of the quake (magnitude over time)
  const cx0 = 56, cx1 = W - 56, cy0 = 490, cy1 = 596;
  x.strokeStyle = 'rgba(22,18,14,0.28)'; x.setLineDash([3, 5]);
  const lo = 1.5, hi = Math.max(q.peak + 0.7, 4.2);
  const yFor = (m) => cy1 - ((Math.min(hi, Math.max(lo, m)) - lo) / (hi - lo)) * (cy1 - cy0);
  x.beginPath(); x.moveTo(cx0, yFor(2)); x.lineTo(cx1, yFor(2)); x.stroke();
  x.beginPath(); x.moveTo(cx0, yFor(3)); x.lineTo(cx1, yFor(3)); x.stroke();
  x.setLineDash([]);
  x.fillStyle = INK; x.globalAlpha = 0.55; x.font = '500 12px "IBM Plex Mono", monospace';
  x.fillText('M2', cx0, yFor(2) - 6);
  x.fillText('M3 QUAKE LINE', cx0, yFor(3) - 6);
  x.globalAlpha = 1;
  const tr = q.trace && q.trace.length > 1 ? [1.8, ...q.trace, 1.8] : [1.8, q.peak, 1.8];
  x.strokeStyle = HOT; x.lineWidth = 3; x.lineJoin = 'round';
  x.beginPath();
  tr.forEach((m, i) => {
    const px = cx0 + (i / (tr.length - 1)) * (cx1 - cx0);
    if (i === 0) x.moveTo(px, yFor(m)); else x.lineTo(px, yFor(m));
  });
  x.stroke();

  // footer
  x.fillStyle = INK; x.globalAlpha = 0.7;
  x.font = '400 14px "IBM Plex Mono", monospace';
  x.fillText('Independent estimate from the pump.fun launch stream. Not financial advice.', 56, H - 48);
  x.globalAlpha = 1;
  x.textAlign = 'right';
  x.font = '600 18px "IBM Plex Mono", monospace';
  const host = (CONFIG.siteUrl || location.host || '').replace(/^https?:\/\//, '').replace(/\/$/, '');
  x.fillText(host, W - 56, H - 46);
  x.textAlign = 'left';
  return c;
}

export function drawMark(x, px, py, s) {
  // crossbar + decaying trace (the T). The stem is drawn first so it emerges from under the bar.
  x.save();
  x.translate(px - 50 * (s / 100) + s / 2, py);
  const u = s / 100;
  x.strokeStyle = HOT;
  x.lineWidth = 7 * u;
  x.lineJoin = 'miter';
  x.miterLimit = 6;
  x.lineCap = 'butt';
  x.beginPath();
  const pts = [[50, 16], [50, 25], [26, 38], [70, 50], [36, 61], [62, 71], [43, 80], [57, 88], [49, 95], [49, 103]];
  pts.forEach(([a, b], i) => (i ? x.lineTo(a * u, b * u) : x.moveTo(a * u, b * u)));
  x.stroke();
  x.fillStyle = INK;
  x.fillRect(12 * u, 10 * u, 76 * u, 13 * u);
  x.restore();
}

export function fmtDur(s) {
  s = Math.max(0, Math.round(s));
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  return `${m}m ${String(s % 60).padStart(2, '0')}s`;
}
