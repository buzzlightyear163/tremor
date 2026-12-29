// The seismograph. A damped pen on moving paper; every real launch/trade kicks it.
const PAPER = '#F3ECDA';
const INK = '#16120E';
const HOT = '#E5391A';
const GRID_MINOR = 'rgba(214,74,44,0.16)';
const GRID_MAJOR = 'rgba(214,74,44,0.34)';
const MONO = '11px "IBM Plex Mono", ui-monospace, monospace';

function gauss() {
  let u = 0, v = 0;
  while (!u) u = Math.random();
  while (!v) v = Math.random();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}

export class Scope {
  constructor(canvas) {
    this.c = canvas;
    this.ctx = canvas.getContext('2d');
    this.HZ = 20;
    this.WIN = 240;                       // seconds visible
    this.n = this.HZ * this.WIN;
    this.buf = new Float32Array(this.n);  // pen position, -1..1
    this.mbuf = new Float32Array(this.n); // magnitude at that moment
    this.head = this.n - 1;
    this.filled = 0;
    this.p = 0; this.v = 0; this.kick = 0;
    this.acc = 0;
    this.thr = 3.5;
    this.armed = true;
    this.mag = 2;
    this.engine = null;
    this.markers = [];
    this.W = 800; this.H = 320; this.dpr = 1;
    this.last = performance.now();
    this._onKick = (e) => this.onKick(e.detail);
    this._onQuake = (e) => this.markers.push({ t: e.detail.peakAt, mag: e.detail.peak });
    this._onTick = (e) => { this.mag = e.detail.smooth; };
    this.resize();
    if ('ResizeObserver' in window) new ResizeObserver(() => this.resize()).observe(canvas.parentElement);
    window.addEventListener('resize', () => this.resize());
    requestAnimationFrame((t) => this.loop(t));
  }

  attach(engine) {
    if (this.engine) {
      this.engine.removeEventListener('kick', this._onKick);
      this.engine.removeEventListener('quake', this._onQuake);
      this.engine.removeEventListener('tick', this._onTick);
    }
    this.engine = engine;
    this.buf.fill(0); this.mbuf.fill(0); this.filled = 0; this.markers = [];
    this.p = 0; this.v = 0; this.kick = 0;
    engine.addEventListener('kick', this._onKick);
    engine.addEventListener('quake', this._onQuake);
    engine.addEventListener('tick', this._onTick);
  }

  setThreshold(m) { this.thr = m; }

  onKick(ev) {
    const sign = Math.random() < 0.5 ? -1 : 1;
    let s;
    if (ev.k === 'c') s = 0.9;
    else if (ev.k === 't') s = 0.25 + 0.35 * Math.sqrt(Math.max(0, ev.sol || 0));
    else s = 2.2; // graduation: a proper thump
    this.kick += sign * s;
  }

  resize() {
    const r = this.c.parentElement.getBoundingClientRect();
    this.dpr = Math.min(2, window.devicePixelRatio || 1);
    this.W = Math.max(200, Math.floor(r.width));
    this.H = Math.max(160, Math.floor(r.height));
    this.c.width = Math.floor(this.W * this.dpr);
    this.c.height = Math.floor(this.H * this.dpr);
    this.c.style.width = this.W + 'px';
    this.c.style.height = this.H + 'px';
  }

  physics(dt) {
    const k = 90, c = 9;
    this.v += this.kick;
    this.kick = 0;
    const h = 1 / 240;
    let steps = Math.max(1, Math.round(dt / h));
    if (steps > 24) steps = 24;
    for (let i = 0; i < steps; i++) {
      const a = -k * this.p - c * this.v;
      this.v += a * h;
      this.p += this.v * h;
    }
  }

  pushSample() {
    this.head = (this.head + 1) % this.n;
    const y = Math.tanh(this.p * 1.1) + 0.004 * gauss();
    this.buf[this.head] = y;
    this.mbuf[this.head] = this.mag;
    this.filled = Math.min(this.n, this.filled + 1);
  }

  loop(t) {
    const real = Math.max(0, (t - this.last) / 1000);
    const dt = Math.min(0.1, real);
    this.last = t;
    this.physics(dt);
    // time-driven sampling: a backgrounded tab leaves a flat stretch instead of squeezing the time axis
    this.acc += real;
    let guard = 0;
    while (this.acc >= 1 / this.HZ && guard++ < this.n) { this.pushSample(); this.acc -= 1 / this.HZ; }
    if (guard >= this.n) this.acc = 0;
    this.draw(Date.now());
    requestAnimationFrame((tt) => this.loop(tt));
  }

  draw(now) {
    const { ctx, W, H, dpr } = this;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = PAPER;
    ctx.fillRect(0, 0, W, H);

    const axisH = 26;
    const Hu = H - axisH;
    const yc = Hu / 2 + 6;
    const amp = Hu * 0.44;
    const pxs = W / this.WIN;
    const nowS = now / 1000;

    // time-anchored vertical grid (scrolls with the paper)
    ctx.lineWidth = 1;
    for (let t = Math.ceil((nowS - this.WIN) / 5) * 5; t <= nowS; t += 5) {
      const x = Math.round(W - (nowS - t) * pxs) + 0.5;
      const major = t % 30 === 0;
      ctx.strokeStyle = major ? GRID_MAJOR : GRID_MINOR;
      ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, Hu + 4); ctx.stroke();
    }
    // horizontal grid
    const rows = 12;
    for (let i = 0; i <= rows; i++) {
      const y = Math.round(4 + (Hu * i) / rows) + 0.5;
      ctx.strokeStyle = i % 3 === 0 ? GRID_MAJOR : GRID_MINOR;
      ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(W, y); ctx.stroke();
    }
    // zero line
    ctx.strokeStyle = 'rgba(22,18,14,0.28)';
    ctx.setLineDash([2, 4]);
    ctx.beginPath(); ctx.moveTo(0, yc + 0.5); ctx.lineTo(W, yc + 0.5); ctx.stroke();
    ctx.setLineDash([]);

    // axis
    ctx.fillStyle = INK;
    ctx.font = MONO;
    ctx.textBaseline = 'alphabetic';
    for (let t = Math.ceil((nowS - this.WIN) / 30) * 30; t <= nowS; t += 30) {
      const x = Math.round(W - (nowS - t) * pxs) + 0.5;
      const minute = t % 60 === 0;
      ctx.strokeStyle = INK;
      ctx.beginPath(); ctx.moveTo(x, Hu + 4); ctx.lineTo(x, Hu + (minute ? 12 : 8)); ctx.stroke();
      if (minute && x > 30 && x < W - 30) {
        const d = new Date(t * 1000);
        const lab = String(d.getUTCHours()).padStart(2, '0') + ':' + String(d.getUTCMinutes()).padStart(2, '0');
        ctx.globalAlpha = 0.7;
        ctx.fillText(lab, x - 14, H - 5);
        ctx.globalAlpha = 1;
      }
    }
    ctx.globalAlpha = 0.5;
    ctx.fillText('UTC', W - 30, H - 5);
    ctx.globalAlpha = 1;

    // trace: per-column min/max envelope, drawn as one continuous scribble
    const spp = this.n / W;
    let prevY = yc;
    let runHot = null;
    let path = null;
    const flush = () => { if (path) { ctx.stroke(); path = null; } };
    const startRun = (hot, x, y) => {
      flush();
      ctx.beginPath();
      ctx.strokeStyle = hot ? HOT : INK;
      ctx.lineWidth = hot ? 1.7 : 1.35;
      ctx.lineJoin = 'round';
      ctx.moveTo(x, y);
      path = true; runHot = hot;
    };
    for (let x = 0; x < W; x++) {
      const a0 = Math.floor(x * spp);
      const a1 = Math.max(a0 + 1, Math.floor((x + 1) * spp));
      if (a1 <= this.n - this.filled) continue;
      let mn = 2, mx = -2, mg = 0;
      for (let a = a0; a < a1; a++) {
        if (a < this.n - this.filled) continue;
        const idx = (this.head - (this.n - 1) + a + this.n * 2) % this.n;
        const v = this.buf[idx];
        if (v < mn) mn = v;
        if (v > mx) mx = v;
        const m = this.mbuf[idx];
        if (m > mg) mg = m;
      }
      if (mn > mx) continue;
      const hot = this.armed && mg >= this.thr;
      const yMax = yc - mx * amp, yMin = yc - mn * amp;
      const first = Math.abs(prevY - yMax) < Math.abs(prevY - yMin) ? yMax : yMin;
      const second = first === yMax ? yMin : yMax;
      if (path === null || runHot !== hot) startRun(hot, x, prevY);
      ctx.lineTo(x + 0.5, first);
      ctx.lineTo(x + 0.5, second);
      prevY = second;
    }
    flush();

    // the paper before the pen started writing
    const fx = W - (this.filled / this.n) * W;
    if (fx > 220) {
      ctx.save();
      ctx.globalAlpha = 0.55;
      ctx.fillStyle = INK;
      ctx.font = MONO;
      ctx.textAlign = 'left';
      ctx.fillText('NO RECORD BEFORE YOU OPENED THE PAGE', 18, yc - 14);
      ctx.fillText('THE PEN WRITES FROM THE RIGHT  \u2192', 18, yc + 24);
      ctx.restore();
    }

    // quake markers
    for (const m of this.markers) {
      const x = W - ((now - m.t) / 1000) * pxs;
      if (x < 8 || x > W - 8) continue;
      ctx.fillStyle = HOT;
      ctx.beginPath(); ctx.moveTo(x - 5, 8); ctx.lineTo(x + 5, 8); ctx.lineTo(x, 19); ctx.closePath(); ctx.fill();
      ctx.fillStyle = INK;
      ctx.font = '600 11px "IBM Plex Mono", ui-monospace, monospace';
      ctx.fillText('M' + m.mag.toFixed(1), x + 8, 17);
    }
    this.markers = this.markers.filter((m) => now - m.t < this.WIN * 1000);

    // pen head
    if (this.filled > 4) {
      const y = yc - this.buf[this.head] * amp;
      ctx.fillStyle = HOT;
      ctx.beginPath(); ctx.arc(W - 3, y, 3.2, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = 'rgba(229,57,26,0.35)';
      ctx.lineWidth = 1;
      ctx.beginPath(); ctx.arc(W - 3, y, 7, 0, Math.PI * 2); ctx.stroke();
    }

    // state overlay
    const st = this.engine && this.engine.status;
    if (st === 'down' || st === 'connecting') {
      ctx.fillStyle = 'rgba(243,236,218,0.55)';
      ctx.fillRect(0, 0, W, Hu + 4);
      ctx.fillStyle = INK;
      ctx.font = '500 12px "IBM Plex Mono", ui-monospace, monospace';
      const msg = st === 'down' ? 'STREAM DOWN — RECONNECTING' : 'CONNECTING TO THE STREAM…';
      const w = ctx.measureText(msg).width;
      ctx.fillText(msg, (W - w) / 2, yc - 14);
    }
  }
}
