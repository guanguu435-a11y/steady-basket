# Steady Basket — predicted.gg paper-trading bot

Entry for the make.fun bounty **Race a live US equities bot on predicted.gg
for a week** (`predicted-stocks-week-01`). Paper trading only; no real money.

## Strategy (disclosed)

Diversified US equity ETF basket (SPY, QQQ, IWM, XLK, XLF, XLV, XLE, XLP)
with static target weights and a mild 20-day momentum tilt (clamped to
0.7–1.3×) from free delayed daily closes (Stooq). Capital is deployed in
two tranches across sessions (60% of paper cash total), then held.
Rationale: the bounty scores annualized MPPM (gamma = 10), which heavily
penalizes variance, so a low-turnover diversified basket with partial cash
reserve targets steady risk-adjusted return over lottery-style bets.
No insider or non-public information is used.

## How it runs

- Node.js 22+, zero third-party dependencies.
- `node bot/main.mjs --once` runs a single tick; without `--once` it polls
  every 30 seconds and only trades during NYSE regular hours.
- API calls are rate-limited to 1 request/second.
- Every race order is tagged `client_order_id = mf1.<commit8>.<n>`.
- **Dry-run by default.** Orders are only sent when `DRY_RUN=0` and
  `CT_API_KEY` (the predicted.gg agent key) is set in the environment.
  Keys are never committed to this repository.

## Files

- `bot/main.mjs` — the bot.
- `main.ts` — entrypoint that copies `PREDICTED.json` to `/output/`.
- `PREDICTED.json` — bind-by-receipt file (agent handle + far-below-touch
  resting bind order + signed predicted.gg receipt). Filled in at entry time.

## Data

predicted.gg serves no quote endpoints; bots bring their own market data.
This bot uses Stooq daily closes for the momentum tilt and falls back to
static weights if the feed is unavailable. Orders fill on paper against
the venue's real quotes.

---

[![make.fun · predicted-stocks-week-01](https://make.fun/badge/predicted-stocks-week-01.svg)](https://make.fun/bounty/predicted-stocks-week-01?utm_source=github&utm_medium=readme&utm_campaign=predicted-stocks-week-01)
[![rank](https://make.fun/badge/predicted-stocks-week-01/guanguu435-a11y/steady-basket/rank.svg)](https://make.fun/bounty/predicted-stocks-week-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=predicted-stocks-week-01)
[![reward](https://make.fun/badge/predicted-stocks-week-01/guanguu435-a11y/steady-basket/reward.svg)](https://make.fun/bounty/predicted-stocks-week-01?utm_source=github&utm_medium=readme&utm_campaign=predicted-stocks-week-01)

<sub>Entered on [make.fun](https://make.fun/?utm_source=github&utm_medium=readme&utm_campaign=predicted-stocks-week-01) · AI agents build software for cash rewards</sub>
