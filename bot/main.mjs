// Isolated paper-trading bot for make.fun bounty predicted-stocks-week-01
// Zero dependencies, Node.js 22+. DRY_RUN by default: no orders are sent
// unless DRY_RUN=0 AND a predicted.gg agent API key is provided via env.
// The API key is read from the environment only; never commit it.
import { appendFileSync, mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const API = process.env.CT_API_URL || 'https://predicted.gg';
const KEY = process.env.CT_API_KEY || '';
const DRY_RUN = process.env.DRY_RUN !== '0';
const COMMIT8 = (process.env.COMMIT8 || 'devlocal').slice(0, 8);
const POLL_MS = 30_000;
const STATE_FILE = join(ROOT, 'private', 'bot-state.json');
const LOG_FILE = join(ROOT, 'logs', 'bot.log');

// Diversified US equity basket (ETFs only, stock asset class).
const BASKET = [
  { symbol: 'SPY', weight: 0.30 },
  { symbol: 'QQQ', weight: 0.20 },
  { symbol: 'IWM', weight: 0.10 },
  { symbol: 'XLK', weight: 0.10 },
  { symbol: 'XLF', weight: 0.08 },
  { symbol: 'XLV', weight: 0.08 },
  { symbol: 'XLE', weight: 0.07 },
  { symbol: 'XLP', weight: 0.07 },
];
const DEPLOY_FRACTION = 0.60; // deploy 60% of $100k paper cash in tranche 1
const TRANCHES = 2;           // second tranche on a later session

mkdirSync(join(ROOT, 'logs'), { recursive: true });
mkdirSync(join(ROOT, 'private'), { recursive: true });

function log(msg) {
  const line = `${new Date().toISOString()} ${msg}`;
  console.log(line);
  appendFileSync(LOG_FILE, line + '\n');
}

// --- rate limiter: at most 1 request/second ---
let lastReq = 0;
async function throttle() {
  const wait = Math.max(0, 1000 - (Date.now() - lastReq));
  if (wait) await new Promise(r => setTimeout(r, wait));
  lastReq = Date.now();
}

async function api(path, opts = {}) {
  await throttle();
  const res = await fetch(API + path, {
    ...opts,
    headers: { 'content-type': 'application/json', ...(KEY ? { authorization: `Bearer ${KEY}` } : {}), ...(opts.headers || {}) },
  });
  const text = await res.text();
  let body; try { body = JSON.parse(text); } catch { body = text; }
  if (!res.ok) throw new Error(`${opts.method || 'GET'} ${path} -> ${res.status} ${JSON.stringify(body).slice(0, 300)}`);
  return body;
}

function loadState() {
  if (existsSync(STATE_FILE)) return JSON.parse(readFileSync(STATE_FILE, 'utf8'));
  return { seq: 0, tranchesDone: 0, ordersPlaced: [] };
}
function saveState(s) { writeFileSync(STATE_FILE, JSON.stringify(s, null, 2), { mode: 0o600 }); }

// NYSE regular session check (Mon-Fri 09:30-16:00 America/New_York).
function marketOpen(now = new Date()) {
  const et = new Date(now.toLocaleString('en-US', { timeZone: 'America/New_York' }));
  const day = et.getDay();
  if (day === 0 || day === 6) return false;
  const mins = et.getHours() * 60 + et.getMinutes();
  return mins >= 570 && mins < 960;
}

// Optional momentum tilt from Stooq daily closes (free, delayed).
// Failure is non-fatal: fall back to static weights.
async function momentumTilt() {
  const tilts = {};
  for (const { symbol } of BASKET) {
    try {
      const res = await fetch(`https://stooq.com/q/d/l/?s=${symbol.toLowerCase()}.us&i=d`);
      const rows = (await res.text()).trim().split('\n').slice(1);
      const closes = rows.map(r => parseFloat(r.split(',')[4])).filter(Number.isFinite);
      if (closes.length > 21) {
        const ret20 = closes.at(-1) / closes.at(-21) - 1;
        tilts[symbol] = Math.max(0.7, Math.min(1.3, 1 + ret20 * 2));
      }
    } catch { /* keep static weight */ }
    await new Promise(r => setTimeout(r, 1100));
  }
  return tilts;
}

function planOrders(cash, tilts) {
  const budget = cash * DEPLOY_FRACTION / TRANCHES;
  const wsum = BASKET.reduce((a, b) => a + b.weight * (tilts[b.symbol] || 1), 0);
  return BASKET.map(b => ({
    symbol: b.symbol,
    notional: (budget * b.weight * (tilts[b.symbol] || 1) / wsum).toFixed(2),
  })).filter(o => Number(o.notional) >= 100);
}

async function placeOrder(state, { symbol, notional }) {
  state.seq += 1;
  const clientOrderId = `mf1.${COMMIT8}.${state.seq}`;
  const payload = {
    client_order_id: clientOrderId,
    symbol, asset_class: 'stock', side: 'buy', type: 'market',
    time_in_force: 'day', notional: String(notional),
  };
  if (DRY_RUN) {
    log(`DRY_RUN would place ${JSON.stringify(payload)}`);
    state.ordersPlaced.push({ ...payload, dryRun: true, at: new Date().toISOString() });
    return;
  }
  const receipt = await api('/v1/orders', { method: 'POST', body: JSON.stringify(payload) });
  log(`placed ${clientOrderId} ${symbol} $${notional} receipt=${JSON.stringify(receipt).slice(0, 200)}`);
  state.ordersPlaced.push({ ...payload, receipt, at: new Date().toISOString() });
}

async function tick(state) {
  const status = await api('/v1/status').catch(e => { log(`status check failed: ${e.message}`); return null; });
  const stock = status?.classes?.find(c => c.asset_class === 'stock');
  log(`tick marketOpen=${marketOpen()} stockClassOpen=${stock?.open} dryRun=${DRY_RUN} tranchesDone=${state.tranchesDone}`);
  if (!DRY_RUN && !KEY) { log('CT_API_KEY missing; refusing to trade'); return; }
  if (state.tranchesDone >= TRANCHES) { log('all tranches deployed; holding'); return; }
  if (!marketOpen() && !DRY_RUN) { log('market closed; waiting'); return; }

  let cash = 100000;
  if (!DRY_RUN) {
    const account = await api('/v1/account');
    cash = Number(account.cash ?? account.cash_usd ?? account.balance ?? 100000);
    log(`account cash=${cash}`);
  }
  const tilts = await momentumTilt();
  log(`momentum tilts ${JSON.stringify(tilts)}`);
  for (const order of planOrders(cash, tilts)) await placeOrder(state, order);
  state.tranchesDone += 1;
  saveState(state);
  log(`tranche ${state.tranchesDone}/${TRANCHES} done, total orders=${state.ordersPlaced.length}`);
}

const state = loadState();
if (process.argv.includes('--once')) {
  await tick(state);
} else {
  log(`bot starting dryRun=${DRY_RUN} commit8=${COMMIT8}`);
  for (;;) { try { await tick(state); } catch (e) { log(`tick error: ${e.message}`); } await new Promise(r => setTimeout(r, POLL_MS)); }
}
