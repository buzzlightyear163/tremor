import { CONFIG, qs } from './config.js';
import { Engine, LEVELS, levelFor, ratioFromMag } from './engine.js';
import { LiveFeed, SimFeed } from './feeds.js';
import { Scope } from './scope.js';
import { Alarm } from './alarm.js';
import { renderCard, fmtDur } from './card.js';

const $ = (id) => document.getElementById(id);
const STORE = 'tremor.quakes.v1';

// ---------------------------------------------------------------- setup
const forceSim = qs('sim') === '1';
const feedUrl = qs('feed') || CONFIG.feedUrl;
const startedAt = Date.now();

const live = new Engine('live');
const feed = new LiveFeed(feedUrl);
let replay = null, replayFeed = null;
let demo = null, demoFeed = null, demoUntil = 0;
let active = live;
let lastTickAt = 0;

const scope = new Scope($('scope'));
const alarm = new Alarm();
scope.attach(active);

feed.addEventListener('status', (e) => {
  const s = e.detail;
  live.status = s === 'down' ? 'down' : s === 'connecting' ? 'connecting' : 'live';
});
feed.addEventListener('ev', (e) => { live.ingest(e.detail); maybeTick(); });
if (!forceSim) feed.start(); else live.status = 'down';

// ---------------------------------------------------------------- engines
function ensureReplay() {
  if (replay) return replay;
  replay = new Engine('replay');
  replay.prefill();
  replay.status = 'live';
  replayFeed = new SimFeed({ loop: true });
  replayFeed.addEventListener('ev', (e) => replay.ingest(e.detail));
  replayFeed.start();
  return replay;
}

function setActive(eng) {
  if (active === eng) return;
  active = eng;
  scope.attach(eng);
  scope.armed = true;
}

function chooseSource() {
  if (demo) return;
  const liveOk = !forceSim && feed.gotData && Date.now() - feed.lastAt < CONFIG.staleSeconds * 1000;
  if (liveOk) {
    setActive(live);
    if (replay) { replayFeed.stop(); replayFeed = null; replay = null; }
  } else if (forceSim || Date.now() - startedAt > CONFIG.feedGraceSeconds * 1000) {
    setActive(ensureReplay());
  }
}

function runDemo() {
  if (demo) return;
  demo = new Engine('demo');
  demo.prefill();
  demo.status = 'live';
  demoFeed = new SimFeed({ loop: false, delay: 5 });
  demoFeed.addEventListener('ev', (e) => demo.ingest(e.detail));
  demo.addEventListener('quake', (e) => { demoRows.unshift(e.detail); renderLog(); });
  demoFeed.start();
  demoUntil = Date.now() + 100 * 1000;
  setActive(demo);
  $('scope-wrap').scrollIntoView({ behavior: 'smooth', block: 'center' });
}

function endDemo() {
  if (!demo) return;
  demoFeed.stop();
  demo = null; demoFeed = null;
  setActive(live);
  chooseSource();
}

function tickAll() {
  lastTickAt = Date.now();
  const sLive = live.tick();
  if (replay) replay.tick();
  if (demo) demo.tick();
  if (demo && Date.now() > demoUntil) endDemo();
  chooseSource();
  alarm.check(sLive);
  render(active === live ? sLive : active.state || sLive);
}
function maybeTick() { if (Date.now() - lastTickAt >= 1000) tickAll(); }
setInterval(() => { if (Date.now() - lastTickAt >= 950) tickAll(); }, 1000);

// ---------------------------------------------------------------- render
const plate = $('plate');
const statusEl = $('status');
const scaleItems = [];
buildScale();

function render(st) {
  if (!st) return;
  const mode = active.mode;
  const calibrating = st.calibrating && mode === 'live';
  const m = st.smooth;
  const lvl = levelFor(m);

  $('plate-m').textContent = m.toFixed(1);
  $('plate-level').textContent = calibrating ? 'Calibrating' : lvl.name;
  $('plate-line').textContent = calibrating ? 'Learning what a normal minute looks like.' : lvl.line;
  plate.classList.toggle('is-cal', calibrating);
  plate.classList.toggle('is-hot', !calibrating && alarm.armed && mode === 'live' && m >= alarm.threshold);
  $('meter-fill').style.width = Math.min(100, (m / 8) * 100) + '%';
  $('meter-thr').style.left = (alarm.threshold / 8) * 100 + '%';
  $('plate-calib').hidden = !calibrating;
  if (calibrating) {
    const r = Math.ceil(st.remaining);
    $('calib-time').textContent = `${Math.floor(r / 60)}:${String(r % 60).padStart(2, '0')}`;
    $('calib-fill').style.width = (st.calib * 100).toFixed(0) + '%';
  }

  $('s-launch').textContent = Math.round(st.L);
  $('s-flow').textContent = Math.round(st.V).toLocaleString('en-US');
  $('s-grad').textContent = mode === 'live' && st.elapsed < 60 && st.G === 0 ? '0' : st.G;
  $('s-heat').textContent = '×' + (st.ratio >= 10 ? st.ratio.toFixed(0) : st.ratio.toFixed(1));
  spark($('sp-launch'), st.hist.map((h) => h.L));
  spark($('sp-flow'), st.hist.map((h) => h.V));

  // status chip + banner
  let label = 'Connecting', cls = '';
  if (mode === 'live') {
    if (active.status === 'live') { label = 'Live'; cls = 'is-live'; }
    else if (active.status === 'down') label = 'Reconnecting';
  } else if (mode === 'replay') { label = 'Replay'; cls = 'is-sim'; }
  else { label = 'Simulation'; cls = 'is-sim'; }
  statusEl.className = 'status ' + cls;
  $('status-text').textContent = label;
  $('hero-dot').style.visibility = mode === 'live' && active.status === 'live' ? 'visible' : 'hidden';

  const banner = $('mode-banner');
  if (mode === 'replay') {
    banner.hidden = false;
    banner.textContent = 'REPLAY — the live stream could not be reached. What you see is a simulation, not real data. Retrying in the background.';
  } else if (mode === 'demo') {
    const left = Math.max(0, Math.ceil((demoUntil - Date.now()) / 1000));
    banner.hidden = false;
    banner.textContent = `SIMULATION — a scripted demo quake, not real data. Back to live in ${left}s.`;
  } else banner.hidden = true;

  // scale: highlight current band
  const idx = LEVELS.indexOf(lvl);
  scaleItems.forEach((li, i) => li.classList.toggle('is-now', !calibrating && i === idx));

  renderAlarmStatus();
}

function spark(svg, arr) {
  const a = arr.slice(-72);
  if (a.length < 2) return;
  const mn = Math.min(...a), mx = Math.max(...a);
  const rng = Math.max(1e-6, mx - mn);
  const pts = a.map((v, i) => `${((i / (a.length - 1)) * 100).toFixed(1)},${(22 - ((v - mn) / rng) * 20).toFixed(1)}`).join(' ');
  svg.firstElementChild.setAttribute('points', pts);
}

function buildScale() {
  const ol = $('scale-list');
  LEVELS.forEach((l, i) => {
    const li = document.createElement('li');
    const r = ratioFromMag(l.min);
    const range = i === 0 ? 'M0+' : `M${l.min.toFixed(1)}+`;
    const x = i === 0 ? 'under ×0.6' : '×' + (r >= 10 ? r.toFixed(0) : r.toFixed(1));
    li.innerHTML = `<span class="scale__m">${range}</span><span class="scale__n">${l.name}</span><span class="scale__l">${l.line}</span><span class="scale__x">${x}</span>`;
    ol.appendChild(li);
    scaleItems.push(li);
  });
}

// ---------------------------------------------------------------- alarm UI
const thr = $('thr');
thr.value = alarm.threshold;
$('sound').checked = alarm.sound;
$('notify').checked = alarm.notify;

function syncThreshold() {
  const v = alarm.threshold;
  $('thr-out').textContent = v.toFixed(1);
  const r = ratioFromMag(v);
  $('thr-ratio').textContent = `≈ ×${r >= 10 ? r.toFixed(0) : r.toFixed(1)} the usual activity`;
  scope.setThreshold(v);
  $('meter-thr').style.left = (v / 8) * 100 + '%';
}
syncThreshold();
thr.addEventListener('input', () => { alarm.setThreshold(parseFloat(thr.value)); syncThreshold(); });
$('sound').addEventListener('change', (e) => alarm.setSound(e.target.checked));
$('notify').addEventListener('change', async (e) => { e.target.checked = await alarm.setNotify(e.target.checked); });
$('arm').addEventListener('click', () => (alarm.armed ? alarm.disarm() : alarm.arm()));
$('test').addEventListener('click', () => alarm.test());
alarm.addEventListener('change', () => { renderAlarmStatus(); });
alarm.addEventListener('fired', (e) => {
  const b = $('alarm-banner');
  $('alarm-banner-m').textContent = 'M' + e.detail.mag.toFixed(1);
  b.querySelector('.alarm-banner__t').textContent = e.detail.test ? 'Test siren. This is what it sounds like.' : 'The trenches just crossed your line.';
  b.hidden = false;
  if (e.detail.test) setTimeout(() => { b.hidden = true; }, 3500);
});
$('alarm-dismiss').addEventListener('click', () => { $('alarm-banner').hidden = true; alarm.stopFlash(); });

function renderAlarmStatus() {
  const el = $('alarm-status');
  const btn = $('arm');
  el.classList.toggle('is-armed', alarm.armed);
  btn.textContent = alarm.armed ? 'Disarm' : 'Arm alarm';
  btn.classList.toggle('btn--hot', !alarm.armed);
  btn.classList.toggle('btn--ink', alarm.armed);
  let txt = 'Disarmed';
  if (alarm.armed) {
    const liveOk = live.status === 'live' && feed.gotData;
    txt = liveOk
      ? `Armed at M${alarm.threshold.toFixed(1)}. Listening to the live stream.`
      : `Armed at M${alarm.threshold.toFixed(1)}. Waiting for the live stream; replays never ring it.`;
  }
  el.querySelector('span').textContent = txt;
}

// ---------------------------------------------------------------- quake log
const demoRows = [];
let stored = loadStore();
live.addEventListener('quake', (e) => {
  stored.unshift(e.detail);
  stored = stored.slice(0, 40);
  saveStore();
  renderLog();
});

function loadStore() { try { return JSON.parse(localStorage.getItem(STORE) || '[]'); } catch { return []; } }
function saveStore() { try { localStorage.setItem(STORE, JSON.stringify(stored)); } catch { /* ignore */ } }

function renderLog() {
  const rows = [...demoRows.map((q) => ({ ...q, mode: 'demo' })), ...stored];
  const body = $('log-body');
  body.innerHTML = '';
  $('log-count').textContent = stored.length + demoRows.length;
  $('log-empty').hidden = rows.length > 0;
  rows.forEach((q) => {
    const d = new Date(q.start);
    const t = d.toISOString().slice(5, 19).replace('T', ' ');
    const tr = document.createElement('tr');
    tr.innerHTML = `
      <td>${t}${q.mode !== 'live' ? ' <b style="color:var(--hot)">SIM</b>' : ''}</td>
      <td><span class="mag"><b>M${q.peak.toFixed(1)}</b><i style="width:${Math.round(q.peak * 14)}px"></i></span></td>
      <td>${q.peakL}</td><td>${q.peakV.toLocaleString('en-US')}</td><td>${fmtDur(q.dur)}</td>
      <td><button class="btn btn--ghost btn--sm" type="button">Share</button></td>`;
    tr.querySelector('button').addEventListener('click', () => openCard(q));
    body.appendChild(tr);
  });
}
renderLog();
$('clear-log').addEventListener('click', () => { stored = []; demoRows.length = 0; saveStore(); renderLog(); });
$('demo').addEventListener('click', runDemo);
$('demo2').addEventListener('click', runDemo);

// ---------------------------------------------------------------- share card
let cardCanvas = null;
async function openCard(q) {
  cardCanvas = await renderCard(q);
  const host = $('modal-canvas');
  host.innerHTML = '';
  host.appendChild(cardCanvas);
  const site = (CONFIG.siteUrl || location.origin).replace(/\/$/, '');
  const tag = CONFIG.ca ? `$${CONFIG.ticker}` : CONFIG.name;
  const sim = q.mode !== 'live' ? ' (simulated)' : '';
  const text = `M${q.peak.toFixed(1)} in the Solana trenches${sim}.\n\n${q.peakL} launches/min and ${q.peakV} SOL/min on fresh coins, ×${ratioFromMag(q.peak).toFixed(1)} the 30-minute baseline, for ${fmtDur(q.dur)}.\n\nLive on ${tag}: ${site}`;
  $('post-x').href = 'https://x.com/intent/post?text=' + encodeURIComponent(text);
  $('dl').onclick = () => {
    cardCanvas.toBlob((b) => {
      const a = document.createElement('a');
      a.href = URL.createObjectURL(b);
      a.download = `tremor-M${q.peak.toFixed(1)}-${new Date(q.start).toISOString().slice(0, 16).replace(/[:T]/g, '')}.png`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 2000);
    }, 'image/png');
  };
  $('modal').hidden = false;
  document.body.style.overflow = 'hidden';
}
function closeCard() { $('modal').hidden = true; document.body.style.overflow = ''; }
$('modal-close').addEventListener('click', closeCard);
$('modal').addEventListener('click', (e) => { if (e.target.id === 'modal') closeCard(); });
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeCard(); });

// ---------------------------------------------------------------- coin block
function copy(text, el, original) {
  const done = () => { const prev = el.textContent; el.textContent = 'Copied'; setTimeout(() => { el.textContent = original || prev; }, 1100); };
  if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(text).then(done, done);
  else { const t = document.createElement('textarea'); t.value = text; document.body.appendChild(t); t.select(); try { document.execCommand('copy'); } catch { /* ignore */ } t.remove(); done(); }
}
if (CONFIG.ca) {
  const short = CONFIG.ca.slice(0, 4) + '…' + CONFIG.ca.slice(-4);
  $('ca-text').textContent = short;
  $('ca-big-text').textContent = CONFIG.ca;
  $('ca-chip').addEventListener('click', () => copy(CONFIG.ca, $('ca-text'), short));
  $('ca-big').addEventListener('click', () => copy(CONFIG.ca, $('ca-big-text'), CONFIG.ca));
} else {
  $('ca-chip').addEventListener('click', () => { location.hash = '#coin'; });
  $('ca-big').style.cursor = 'default';
}
if (CONFIG.buyUrl) {
  for (const id of ['buy-btn', 'buy-btn2']) { const a = $(id); a.href = CONFIG.buyUrl; a.target = '_blank'; a.rel = 'noopener'; a.hidden = false; }
}
if (CONFIG.xHandle) {
  for (const id of ['x-btn', 'x-btn2']) { const a = $(id); a.href = 'https://x.com/' + CONFIG.xHandle; a.hidden = false; }
}

tickAll();

// handy for testing from the console
window.__tremor = { live, feed, alarm, scope, get active() { return active; }, runDemo };
