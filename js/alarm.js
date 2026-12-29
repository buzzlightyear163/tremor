// The alarm: sound + notification + title flash. Armed state and threshold persist per device.
const KEY = 'tremor.alarm.v1';

export class Alarm extends EventTarget {
  constructor() {
    super();
    this.armed = false;
    this.threshold = 3.5;
    this.sound = true;
    this.notify = false;
    this.cooldownUntil = 0;
    this.ctx = null;
    this.flashTimer = null;
    this.baseTitle = document.title;
    try {
      const s = JSON.parse(localStorage.getItem(KEY) || 'null');
      if (s) {
        this.threshold = Math.min(7, Math.max(2.5, +s.threshold || 3.5));
        this.sound = s.sound !== false;
        this.notify = !!s.notify && typeof Notification !== 'undefined' && Notification.permission === 'granted';
        // armed state is intentionally not restored: arming needs a click (browsers block audio otherwise)
      }
    } catch { /* ignore */ }
  }

  save() {
    try { localStorage.setItem(KEY, JSON.stringify({ threshold: this.threshold, sound: this.sound, notify: this.notify })); } catch { /* ignore */ }
  }

  ensureAudio() {
    if (!this.ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (AC) this.ctx = new AC();
    }
    if (this.ctx && this.ctx.state === 'suspended') this.ctx.resume();
  }

  arm() { this.ensureAudio(); this.armed = true; this.dispatchEvent(new Event('change')); }
  disarm() { this.armed = false; this.stopFlash(); this.dispatchEvent(new Event('change')); }

  setThreshold(m) { this.threshold = m; this.save(); this.dispatchEvent(new Event('change')); }
  setSound(on) { this.sound = on; this.save(); this.dispatchEvent(new Event('change')); }

  async setNotify(on) {
    if (on) {
      if (typeof Notification === 'undefined') { this.notify = false; }
      else {
        let p = Notification.permission;
        if (p === 'default') p = await Notification.requestPermission();
        this.notify = p === 'granted';
      }
    } else this.notify = false;
    this.save();
    this.dispatchEvent(new Event('change'));
    return this.notify;
  }

  /** Called every second with the live state. Returns true if it fired. */
  check(state) {
    if (!this.armed || state.mode !== 'live' || state.calibrating) return false;
    if (Date.now() < this.cooldownUntil) return false;
    if (state.smooth >= this.threshold) {
      this.cooldownUntil = Date.now() + 5 * 60 * 1000;
      this.fire(state.smooth, state);
      return true;
    }
    return false;
  }

  fire(m, state) {
    this.siren();
    this.flash(m);
    if (this.notify && typeof Notification !== 'undefined' && Notification.permission === 'granted') {
      try {
        new Notification(`M${m.toFixed(1)} in the Solana trenches`, {
          body: state ? `${Math.round(state.L)} launches/min · ${Math.round(state.V)} SOL/min on fresh coins` : 'The trenches are moving.',
          tag: 'tremor-alarm',
        });
      } catch { /* ignore */ }
    }
    this.dispatchEvent(new CustomEvent('fired', { detail: { mag: m } }));
  }

  /** Two-tone siren, ~2.4s. Quiet on purpose. */
  siren() {
    if (!this.sound) return;
    this.ensureAudio();
    const ctx = this.ctx;
    if (!ctx) return;
    const t0 = ctx.currentTime + 0.02;
    const master = ctx.createGain();
    master.gain.value = 0.16;
    master.connect(ctx.destination);
    for (let i = 0; i < 8; i++) {
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      o.type = 'square';
      o.frequency.value = i % 2 === 0 ? 880 : 660;
      const s = t0 + i * 0.3;
      g.gain.setValueAtTime(0.0001, s);
      g.gain.exponentialRampToValueAtTime(1, s + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, s + 0.26);
      o.connect(g); g.connect(master);
      o.start(s); o.stop(s + 0.28);
    }
  }

  flash(m) {
    this.stopFlash();
    let on = false;
    this.flashTimer = setInterval(() => {
      on = !on;
      document.title = on ? `● M${m.toFixed(1)} — TREMOR` : this.baseTitle;
    }, 700);
    setTimeout(() => this.stopFlash(), 30000);
  }

  stopFlash() {
    if (this.flashTimer) clearInterval(this.flashTimer);
    this.flashTimer = null;
    document.title = this.baseTitle;
  }

  test() { this.siren(); this.dispatchEvent(new CustomEvent('fired', { detail: { mag: this.threshold, test: true } })); }
}
