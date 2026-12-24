// Steady Basket: diversified ETF paper-trading bot for predicted.gg.
// Written for the make.fun bounty predicted-stocks-week-01.
// Safety first: dry-run unless DRY_RUN=0 and CT_API_KEY is set.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const STATE_FILE = join(HERE, '..', '.steady-basket-state.json');
const API_BASE = process.env.PREDICTED_API ?? 'https://predicted.gg';
const API_KEY = process.env.CT_API_KEY ?? '';
const COMMIT8 = process.env.COMMIT8 ?? 'devbuild';
const LIVE = process.env.DRY_RUN === '0' && API_KEY.length > 0;
const TICK_MS = 30_000;
const MIN_GAP_MS = 1_100; // stay under the venue's 1 request/second limit

// Static target weights across broad and sector ETFs. The basket keeps
// single-name risk out entirely; cash stays as a variance damper because
// the bounty score (MPPM, gamma 10) punishes drawdowns hard.
const TARGETS = [
  ['SPY', 0.24], ['QQQ', 0.16], ['IWM', 0.08], ['XLK', 0.10],
  ['XLF', 0.08], ['XLV', 0.08], ['XLE', 0.05], ['XLP', 0.05],
];
const DEPLOY_FRACTION = 0.60; // of starting paper cash, in two tranches
const TRANCHES = 2;

let lastCallAt = 0;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function api(path, options = {}) {
  const wait = lastCallAt + MIN_GAP_MS - Date.now();
  if (wait > 0) await sleep(wait);
  lastCallAt = Date.now();
  const res = await fetch(`${API_BASE}${path}`, {
    ...options,
    headers: {
      'content-type': 'application/json',
      authorization: `Bearer ${API_KEY}`,
      ...(options.headers ?? {}),
    },
  });
  const text = await res.text();
  let body = null;
  try { body = JSON.parse(text); } catch { body = { raw: text }; }
  if (!res.ok) throw new Error(`${path} -> HTTP ${res.status}: ${text.slice(0, 200)}`);
  return body;
}

function loadState() {
  if (!existsSync(STATE_FILE)) return { tranche: 0, sequence: 0, done: false };
  try { return JSON.parse(readFileSync(STATE_FILE, 'utf8')); }
  catch { return { tranche: 0, sequence: 0, done: false }; }
}

function saveState(state) {
  mkdirSync(dirname(STATE_FILE), { recursive: true });
  writeFileSync(STATE_FILE, JSON.stringify(state, null, 2));
}

// NYSE regular session, evaluated in America/New_York so DST is handled.
function marketOpen(now = new Date()) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/New_York', weekday: 'short',
    hour: '2-digit', minute: '2-digit', hour12: false,
  }).formatToParts(now);
  const get = (type) => parts.find((p) => p.type === type)?.value ?? '';
  if (['Sat', 'Sun'].includes(get('weekday'))) return false;
  const minutes = Number(get('hour')) * 60 + Number(get('minute'));
  return minutes >= 9 * 60 + 30 && minutes < 16 * 60;
}

// Mild 20-day momentum tilt from Stooq daily closes. Any failure (the
// feed sometimes challenges bots) silently falls back to static weights.
async function momentumTilt(symbol) {
  try {
    const url = `https://stooq.com/q/d/l/?s=${symbol.toLowerCase()}.us&i=d`;
    const res = await fetch(url, { signal: AbortSignal.timeout(8000) });
    if (!res.ok) return 1;
    const closes = (await res.text()).trim().split('\n').slice(1)
      .map((line) => Number(line.split(',')[4]))
      .filter((n) => Number.isFinite(n) && n > 0);
    if (closes.length < 21) return 1;
    const recent = closes.at(-1);
    const monthAgo = closes.at(-21);
    const drift = recent / monthAgo - 1;
    return Math.min(1.3, Math.max(0.7, 1 + drift));
  } catch {
    return 1;
  }
}

async function planOrders(cash) {
  const budget = (cash * DEPLOY_FRACTION) / TRANCHES;
  const tilted = [];
  for (const [symbol, weight] of TARGETS) {
    tilted.push([symbol, weight * (await momentumTilt(symbol))]);
  }
  const total = tilted.reduce((sum, [, w]) => sum + w, 0);
  return tilted
    .map(([symbol, w]) => ({ symbol, notional: Math.floor((budget * w) / total) }))
    .filter((order) => order.notional >= 25);
}

async function tick() {
  const state = loadState();
  if (state.done) { console.log('both tranches deployed; holding'); return; }
  if (!marketOpen()) { console.log('market closed; waiting'); return; }

  const account = LIVE ? await api('/v1/account') : { cash: 100_000 };
  const cash = Number(account.cash ?? account.buying_power ?? 0);
  if (!(cash > 0)) throw new Error('no paper cash reported');

  const orders = await planOrders(cash);
  for (const order of orders) {
    state.sequence += 1;
    const clientOrderId = `mf1.${COMMIT8}.${state.sequence}`;
    const payload = {
      client_order_id: clientOrderId,
      symbol: order.symbol,
      asset_class: 'stock',
      side: 'buy',
      type: 'market',
      time_in_force: 'day',
      notional: String(order.notional),
    };
    if (LIVE) {
      const placed = await api('/v1/orders', {
        method: 'POST', body: JSON.stringify(payload),
      });
      console.log('placed', clientOrderId, order.symbol, order.notional, placed.id ?? '');
    } else {
      console.log('dry-run', clientOrderId, order.symbol, order.notional);
    }
    saveState(state);
  }

  state.tranche += 1;
  state.done = state.tranche >= TRANCHES;
  saveState(state);
  console.log(`tranche ${state.tranche}/${TRANCHES} complete`);
}

const once = process.argv.includes('--once');
console.log(`steady-basket starting (${LIVE ? 'LIVE paper' : 'dry-run'}, commit ${COMMIT8})`);
await tick().catch((err) => { console.error(err.message); process.exitCode = 1; });
if (!once) {
  setInterval(() => tick().catch((err) => console.error(err.message)), TICK_MS);
}
