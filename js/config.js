// TREMOR — project config. Fill these in at launch; everything else reads from here.
export const CONFIG = {
  name: 'TREMOR',
  ticker: 'TREMOR',
  tagline: 'The Richter scale for Solana memes.',

  // Paste the contract address here when the coin is created. Empty = site says "CA drops on X at launch".
  ca: '',
  // Where to buy (pump.fun coin page or LaunchLab link). Empty = the Buy button is hidden.
  buyUrl: '',
  // X handle without @. Empty = the X link is hidden.
  xHandle: '',
  // Canonical site URL once the domain is connected (used in share text). Empty = current origin.
  siteUrl: '',

  // Live feed. PumpPortal's free public stream: new launches, trades on fresh coins, graduations.
  feedUrl: 'wss://pumpportal.fun/api/data',
  // Seconds without a single event before the page falls back to a clearly-labelled replay.
  feedGraceSeconds: 12,
  staleSeconds: 45,

  // Fresh-coin trade subscriptions: how long each new coin's trades are counted, and a hard cap.
  freshWindowSeconds: 480,
  maxTradeSubs: 320,

  // Magnitude model (see "How it measures" on the site).
  // M = 2 + 2.2 * log10(ratio), ratio = sqrt((launches/min vs baseline) * (SOL/min vs baseline))
  magBase: 2,
  magScale: 2.2,
  quakeStart: 3.0,   // a recorded quake begins above this magnitude
  quakeEnd: 2.6,     // and ends once it has been below this for 20s
  calibrateSeconds: 300,

  // Priors used only while a first-time visitor's baseline is calibrating.
  priorLaunchesPerMin: 9,
  priorSolPerMin: 110,
};

export function qs(name) {
  try { return new URLSearchParams(location.search).get(name); } catch { return null; }
}
