// Data sources. LiveFeed talks to PumpPortal's public stream; SimFeed produces a clearly-labelled replay/demo.
import { CONFIG } from './config.js';

/** Live: new launches, trades on fresh coins (first N minutes), graduations. One socket only. */
export class LiveFeed extends EventTarget {
  constructor(url = CONFIG.feedUrl) {
    super();
    this.url = url;
    this.ws = null;
    this.retry = 0;
    this.status = 'connecting';
    this.subs = new Map();      // mint -> subscribed at (ms)
    this.pending = [];          // mints waiting to be subscribed
    this.gotData = false;
    this.timers = [];
    this.stopped = false;
  }

  _set(s) {
    if (this.status === s) return;
    this.status = s;
    this.dispatchEvent(new CustomEvent('status', { detail: s }));
  }

  start() {
    this.stopped = false;
    this._connect();
    this.timers.push(setInterval(() => this._flush(), 1000));
    this.timers.push(setInterval(() => this._expire(), 10000));
  }

  stop() {
    this.stopped = true;
    this.timers.forEach(clearInterval);
    this.timers = [];
    try { this.ws && this.ws.close(); } catch { /* ignore */ }
  }

  _send(obj) {
    if (this.ws && this.ws.readyState === 1) this.ws.send(JSON.stringify(obj));
  }

  _connect() {
    if (this.stopped) return;
    this._set('connecting');
    let ws;
    try { ws = new WebSocket(this.url); } catch { this._scheduleRetry(); return; }
    this.ws = ws;
    ws.onopen = () => {
      this.retry = 0;
      this.subs.clear();
      this._send({ method: 'subscribeNewToken' });
      this._send({ method: 'subscribeMigration' });
      this._set('open');
    };
    ws.onmessage = (m) => {
      let d;
      try { d = JSON.parse(m.data); } catch { return; }
      this._handle(d);
    };
    ws.onerror = () => { /* onclose follows */ };
    ws.onclose = () => { this._set('down'); this._scheduleRetry(); };
  }

  _scheduleRetry() {
    if (this.stopped) return;
    this.retry++;
    const wait = Math.min(30000, 1500 * Math.pow(1.7, this.retry));
    setTimeout(() => this._connect(), wait);
  }

  _handle(d) {
    if (!d || typeof d !== 'object') return;
    const tx = d.txType;
    if (tx === 'create' && d.mint) {
      this._emit({ k: 'c', mint: d.mint, name: d.name, symbol: d.symbol, sol: d.solAmount || 0 });
      if (d.solAmount) this._emit({ k: 't', sol: Number(d.solAmount) || 0, mint: d.mint });
      this.pending.push(d.mint);
    } else if ((tx === 'buy' || tx === 'sell') && d.mint) {
      this._emit({ k: 't', sol: Number(d.solAmount) || 0, mint: d.mint });
    } else if (tx === 'migrate' || (d.mint && d.pool && !tx)) {
      this._emit({ k: 'm', mint: d.mint });
    }
  }

  _emit(ev) {
    this.gotData = true;
    this.lastAt = Date.now();
    if (this.status !== 'live') this._set('live');
    this.dispatchEvent(new CustomEvent('ev', { detail: ev }));
  }

  _flush() {
    if (!this.pending.length) return;
    // respect the hard cap: drop the oldest subscriptions first
    const room = CONFIG.maxTradeSubs - this.subs.size;
    if (room < this.pending.length) this._drop(this.pending.length - room);
    const keys = this.pending.splice(0, 60);
    const now = Date.now();
    keys.forEach((k) => this.subs.set(k, now));
    this._send({ method: 'subscribeTokenTrade', keys });
  }

  _drop(count) {
    const keys = [...this.subs.entries()].sort((a, b) => a[1] - b[1]).slice(0, count).map((e) => e[0]);
    keys.forEach((k) => this.subs.delete(k));
    if (keys.length) this._send({ method: 'unsubscribeTokenTrade', keys });
  }

  _expire() {
    const cutoff = Date.now() - CONFIG.freshWindowSeconds * 1000;
    const keys = [];
    for (const [k, t] of this.subs) if (t < cutoff) keys.push(k);
    if (!keys.length) return;
    keys.forEach((k) => this.subs.delete(k));
    this._send({ method: 'unsubscribeTokenTrade', keys });
  }
}

const poisson = (lambda) => {
  if (lambda <= 0) return 0;
  const L = Math.exp(-lambda);
  let k = 0, p = 1;
  do { k++; p *= Math.random(); } while (p > L && k < 60);
  return k - 1;
};
const lognormal = (median, sigma) => median * Math.exp(sigma * gauss());
function gauss() {
  let u = 0, v = 0;
  while (!u) u = Math.random();
  while (!v) v = Math.random();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}

/**
 * Simulated stream with a scripted quake. Used for (a) the demo button and (b) the labelled
 * replay shown when the live stream can't be reached. It never feeds the live engine.
 */
export class SimFeed extends EventTarget {
  /** @param {{loop?:boolean, delay?:number}} opts  delay: seconds before the quake starts */
  constructor(opts = {}) {
    super();
    this.loop = !!opts.loop;
    this.delay = opts.delay ?? 6;
    this.t = 0;
    this.timer = null;
    this.status = 'live';
  }

  /** Activity multiplier over time. Shape: rise 14s, hold ~18s, decay ~40s. */
  mult(t) {
    let s = t;
    if (this.loop) s = t % 200 - 40;      // quake begins 40s into each 200s cycle
    else s = t - this.delay;
    if (s < 0) return 1;
    const peak = 9;
    if (s < 14) return 1 + (peak - 1) * (s / 14) ** 1.4;
    if (s < 32) return peak * (0.9 + 0.2 * Math.sin(s * 1.7));
    if (s < 72) return 1 + (peak - 1) * Math.exp(-(s - 32) / 11);
    return 1;
  }

  start() {
    const dt = 0.1;
    this.timer = setInterval(() => {
      this.t += dt;
      const m = this.mult(this.t);
      const nL = poisson(0.15 * m * dt);
      const nT = poisson(2.9 * m * dt);
      const nG = poisson(0.012 * m * dt);
      for (let i = 0; i < nL; i++) this._emit({ k: 'c' });
      for (let i = 0; i < nT; i++) {
        const whale = Math.random() < 0.012 * m;
        this._emit({ k: 't', sol: whale ? lognormal(7, 0.6) : lognormal(0.33, 1.05) });
      }
      for (let i = 0; i < nG; i++) this._emit({ k: 'm' });
    }, dt * 1000);
  }

  stop() { clearInterval(this.timer); this.timer = null; }

  _emit(ev) { this.dispatchEvent(new CustomEvent('ev', { detail: ev })); }
}
