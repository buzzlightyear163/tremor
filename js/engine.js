// TREMOR engine: turns a stream of launches / trades / graduations into a magnitude.
import { CONFIG } from './config.js';

const N = 3700; // seconds of per-second history kept

export const median = (arr) => {
  if (!arr.length) return 0;
  const s = [...arr].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

export const magFromRatio = (r) =>
  Math.max(0, Math.min(9.9, CONFIG.magBase + CONFIG.magScale * Math.log10(Math.max(r, 0.01))));

export const ratioFromMag = (m) => Math.pow(10, (m - CONFIG.magBase) / CONFIG.magScale);

export const LEVELS = [
  { min: 0,   name: 'Dead quiet', line: 'Even the bots are idling.' },
  { min: 1.5, name: 'Background', line: 'Normal trench noise.' },
  { min: 2.5, name: 'Minor',      line: 'Felt by the early birds.' },
  { min: 3.5, name: 'Light',      line: 'Traders start looking up.' },
  { min: 4.5, name: 'Moderate',   line: 'Timelines are shaking.' },
  { min: 5.5, name: 'Strong',     line: 'Every terminal lights up.' },
  { min: 6.5, name: 'Major',      line: 'It is 2024 in here.' },
];

export const levelFor = (m) => {
  let out = LEVELS[0];
  for (const l of LEVELS) if (m >= l.min) out = l;
  return out;
};

const HIST_KEY = 'tremor.hist.v1';

export class Engine extends EventTarget {
  /**
   * @param {'live'|'replay'|'demo'} mode
   * @param {{restore?: boolean}} opts
   */
  constructor(mode = 'live', opts = {}) {
    super();
    this.mode = mode;
    this.t0 = Date.now();
    this.L = new Uint16Array(N);
    this.V = new Float32Array(N);
    this.cur = 0;               // current second index since t0
    this.migs = [];             // graduation timestamps (ms)
    this.hist = [];             // {L, V} samples every 5s, max 30 min
    this.lastSample = 0;
    this.smooth = CONFIG.magBase;
    this.mag = CONFIG.magBase;
    this.ratio = 1;
    this.restored = false;
    this.status = 'connecting'; // connecting | live | down
    this.quake = null;          // quake in progress
    this.quakes = [];
    this.aboveTicks = 0;
    this.belowTicks = 0;
    this.lastEventAt = 0;
    this.totals = { launches: 0, trades: 0, migrations: 0 };
    if (mode === 'live' && opts.restore !== false) this.restore();
  }

  // ---- baseline persistence (so returning visitors skip calibration) ----
  restore() {
    try {
      const raw = JSON.parse(localStorage.getItem(HIST_KEY) || 'null');
      if (raw && Date.now() - raw.t < 20 * 60 * 1000 && raw.h && raw.h.length >= 24) {
        this.hist = raw.h.slice(-360);
        this.restored = true;
      }
    } catch { /* ignore */ }
  }
  persist() {
    if (this.mode !== 'live' || this.hist.length < 24) return;
    try { localStorage.setItem(HIST_KEY, JSON.stringify({ t: Date.now(), h: this.hist })); } catch { /* ignore */ }
  }

  /** Pre-fill a plausible baseline (used by replay + demo engines, clearly labelled in the UI). */
  prefill(L = CONFIG.priorLaunchesPerMin, V = CONFIG.priorSolPerMin) {
    this.hist = [];
    for (let i = 0; i < 120; i++) {
      this.hist.push({ L: L * (0.85 + Math.random() * 0.3), V: V * (0.8 + Math.random() * 0.4) });
    }
    this.restored = true;
  }

  // ---- ingest ----
  _advance(sec) {
    while (this.cur < sec) {
      this.cur++;
      const i = this.cur % N;
      this.L[i] = 0; this.V[i] = 0;
    }
  }
  _sec(now = Date.now()) { return Math.floor((now - this.t0) / 1000); }

  /** ev: {k:'c'|'t'|'m', sol?:number} */
  ingest(ev, now = Date.now()) {
    this._advance(this._sec(now));
    const i = this.cur % N;
    this.lastEventAt = now;
    if (ev.k === 'c') { this.L[i]++; this.totals.launches++; }
    else if (ev.k === 't') { this.V[i] += ev.sol || 0; this.totals.trades++; }
    else if (ev.k === 'm') { this.migs.push(now); this.totals.migrations++; }
    this.dispatchEvent(new CustomEvent('kick', { detail: ev }));
  }

  // ---- once per second ----
  tick(now = Date.now()) {
    const sec = this._sec(now);
    this._advance(sec);
    const elapsed = Math.max(0, (now - this.t0) / 1000);

    // trailing 60s window (scaled up while the first minute is still filling)
    let l = 0, v = 0;
    const span = Math.min(60, sec + 1);
    for (let k = 0; k < span; k++) {
      const i = (this.cur - k + N * 2) % N;
      l += this.L[i]; v += this.V[i];
    }
    const scale = 60 / Math.max(10, span);
    const Lm = l * scale, Vm = v * scale;

    // migrations in the last hour
    const cutoff = now - 3600e3;
    while (this.migs.length && this.migs[0] < cutoff) this.migs.shift();
    const Gh = this.migs.length;

    // sample the baseline history every 5s
    if (elapsed >= 15 && now - this.lastSample >= 5000) {
      this.lastSample = now;
      this.hist.push({ L: Lm, V: Vm });
      if (this.hist.length > 360) this.hist.shift();
      if (Math.floor(elapsed) % 30 < 5) this.persist();
    }

    // baseline: median of trailing 30 min, blended with priors while a first visit calibrates
    const n = this.hist.length;
    let bL = CONFIG.priorLaunchesPerMin, bV = CONFIG.priorSolPerMin;
    if (n >= 6) {
      const mL = median(this.hist.map((h) => h.L));
      const mV = median(this.hist.map((h) => h.V));
      const a = this.restored ? 1 : Math.min(1, elapsed / CONFIG.calibrateSeconds);
      bL = bL * (1 - a) + mL * a;
      bV = bV * (1 - a) + mV * a;
    }
    const calibrating = !this.restored && elapsed < CONFIG.calibrateSeconds;
    const calib = this.restored ? 1 : Math.min(1, elapsed / CONFIG.calibrateSeconds);

    const ratio = Math.sqrt(((Lm + 1) / (bL + 1)) * ((Vm + 5) / (bV + 5)));
    const mag = magFromRatio(ratio);
    this.smooth += (mag - this.smooth) * 0.3;

    this.ratio = ratio;
    this.mag = mag;
    this.state = {
      mode: this.mode, status: this.status,
      L: Lm, V: Vm, G: Gh, bL, bV, ratio, mag, smooth: this.smooth,
      calibrating, calib, remaining: Math.max(0, CONFIG.calibrateSeconds - elapsed),
      hist: this.hist, totals: this.totals, elapsed, now,
    };

    if (!calibrating) this._detect(now, Lm, Vm);
    this.dispatchEvent(new CustomEvent('tick', { detail: this.state }));
    return this.state;
  }

  _detect(now, L, V) {
    const m = this.smooth;
    if (!this.quake) {
      this.aboveTicks = m >= CONFIG.quakeStart ? this.aboveTicks + 1 : 0;
      if (this.aboveTicks >= 4) {
        this.quake = { id: now, mode: this.mode, start: now, peak: m, peakAt: now, peakL: L, peakV: V, trace: [] };
        this.belowTicks = 0;
        this.dispatchEvent(new CustomEvent('quakestart', { detail: this.quake }));
      }
    } else {
      const q = this.quake;
      if (m > q.peak) { q.peak = m; q.peakAt = now; }
      if (L > q.peakL) q.peakL = L;
      if (V > q.peakV) q.peakV = V;
      if (Math.floor((now - q.start) / 1000) % 2 === 0 && q.trace.length < 120) q.trace.push(+m.toFixed(2));
      this.belowTicks = m < CONFIG.quakeEnd ? this.belowTicks + 1 : 0;
      if (this.belowTicks >= 20) {
        q.end = now;
        q.dur = Math.round((now - q.start) / 1000) - 20;
        this.quake = null;
        this.aboveTicks = 0;
        if (q.dur >= 6) {
          q.peak = +q.peak.toFixed(1);
          q.peakL = Math.round(q.peakL);
          q.peakV = Math.round(q.peakV);
          this.quakes.push(q);
          this.dispatchEvent(new CustomEvent('quake', { detail: q }));
        }
      }
    }
  }
}
