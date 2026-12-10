# Research standards

How this lab decides whether a strategy has an edge. The rules are the ones professional quantitative research groups apply to their own ideas: assume a result is luck until the evidence says otherwise, count every attempt, and charge realistic costs.

Run `npm run evidence` to build the scorecard, then open `/evidence` on the dashboard.

## The pipeline

1. **Collect.** The futures worker archives every completed one-minute NQ/MNQ bar to `runs/market-archive/`. The public feed keeps only about 30 days of minute history, so the archive is the only way the sample can grow. `npm run evidence:backfill` loads what the provider still has.
2. **Replay.** `src/evidence.mjs` replays the archive through the same engine and signal code as the forward paper worker. Signals use closed bars, fill at the next open, and a bar that touches both stop and target counts as a stop.
3. **Measure twice.**
   - *Signal study*: every signal is taken with one MNQ contract, one position at a time, with no daily cap. This measures the setup.
   - *Paper account*: the same bars under the account's real limits ($10,000, 0.25% risk per trade). Most signals have stops wider than the $25 budget and are rejected, so the account alone collects evidence far too slowly and only from the tightest setups.
4. **Stress.** The signal study is repeated with no costs, base costs (1 tick + $1 per side), 2x and 3x. An edge that disappears at 2x costs is not an edge.
5. **Score.** Each strategy is checked against the gates in `config/promotion-gates.json`.

## Promotion gates

| Gate | Threshold | Why |
|---|---|---|
| Trading days | at least 60 | Covers more than one market regime. |
| Closed trades | at least 250 | The OrderFlows course itself asks for 250 or more replay trades. |
| t-statistic of mean daily P&L | at least 3.0 | Harvey, Liu and Zhu's hurdle for a finding that came out of a search. |
| Deflated Sharpe probability | at least 0.95 | The result must beat the best outcome luck would produce across all trials. |
| Bootstrap lower bound on mean daily P&L | above 0 | The 95% interval must exclude zero. |
| Net P&L at 2x costs | above 0 | Survives worse fills than assumed. |
| Both halves of the sample | each above 0 | The result is not one lucky stretch. |
| Probability of backtest overfitting | at most 0.2 | The in-sample winner should stay above the median out of sample. |
| Share of signals the account can afford | at least 50% | The paper account must actually be able to trade the setup. |
| Paper-account maximum drawdown | at most 4% of equity | Matches the $2,000 limit on a $50,000 account. |

Verdicts:

- **Candidate**: every gate passed. Eligible for an extended paper trial on real-time data. This is not approval to trade live.
- **Reject**: the sample is large enough and a gate failed, or the 95% interval on mean daily P&L is already entirely below zero.
- **Insufficient evidence**: too few days or trades to tell skill from luck.

## Long-history study

`npm run research:daily` tests six published Nasdaq-100 effects on daily data from 1985. The rules, costs, holdout and gates were committed in `config/daily-hypotheses.json` (commit 52dabbf) before any daily data was downloaded. Each effect counts as a trial, bringing the total to 42.

Gates: t-statistic of at least 3.0, deflated Sharpe probability of at least 0.95, a bootstrap lower bound above zero, positive at 2 bp per side, positive in each half, and positive after the year of publication over at least 10 years.

First result (December 2026): no effect passed. Buy and hold, long/flat time-series momentum, the 10-month moving average and turn of the month each passed five of six gates and failed only the deflated Sharpe test. The overnight effect failed five. Holding one MNQ on a $10,000 account would at some point have lost essentially the whole account under every effect.

The first attempt silently received quarterly bars, because the provider downsamples `range=max` requests. That run was discarded, not counted as evidence, and the loader now rejects non-daily data.

## Day-trading replication

`npm run research:intraday` replicates two published day-trading strategies on about two years of hourly QQQ bars: last-half-hour momentum (Gao, Han, Li and Zhou, 2018) and noise-band momentum (Zarattini, Aziz and Barbon, 2024). The rules, costs and gates were committed in `config/intraday-replications.json` (commit 06b3c8d) before any hourly data was fetched. Nearly all of the sample postdates both papers, so this is an out-of-sample replication. It is judged at one-sided 5% significance, Bonferroni-corrected for two tests (t of at least 1.96), plus positive at doubled costs and positive in both halves.

First result (December 2026, 730 days): neither replicated.

- Last-half-hour momentum lost 6.8% a year after costs (t = -2.66). Before costs it was about flat; trading twice a day at 1 bp per side costs about 5% a year.
- Noise-band momentum earned 4.5% a year (Sharpe 0.49, t = 0.83). It was positive in both halves and at doubled costs but is not statistically distinguishable from zero; the 95% interval is -4.7% to +15.4% a year.

Per the pre-registration, no parameter was changed and no further variant of either strategy will be tested on this sample. A forward record, added after the results, counts only days after 2026-12-09 and is reviewed at 250 forward days.

## 100-strategy search

`npm run research:search` runs 100 day-trading rules in ten families on the same hourly QQQ bars: opening gaps, first-hour moves, prior-day returns and ranges, weekdays, trend filters, first-hour range breakouts and unconditional baselines. The grid, the selection rule and the holdout gate were committed with the code and its synthetic-data tests (commit ae6528a) before any rule ran on real data. Variants of the two replicated strategies were excluded.

Design: the first 60% of days (408) is for selection; the top five by t-statistic are then tested once on the last 40% (272 days), needing t of at least 2.33 (Bonferroni for five) and a profit at doubled costs.

First result (December 2026):

- 3 of 100 rules reached t of 1.645 on the development data, against about 5 expected from luck alone.
- White's reality check gave the best development result a p-value of 0.38: a search this size on data with no edge produces a winner that good about 38% of the time.
- Across all 100, development rank and holdout rank had a correlation of 0.03. Past performance in this sample did not predict future performance at all.
- All five selected rules failed the holdout. Three of them (prior-day reversal at three thresholds) went from +18% to +29% a year in development to -22% to -25% in the holdout.

Per the pre-registration, the grid is not extended or re-run on this sample. Total trials counted across the lab: 113.

## Forward paper trial: noise band

The noise-band rule (Zarattini, Aziz and Barbon) did not replicate, with a t-stat of 0.83. Among everything tested, it was the only rule that stayed positive in both halves of the sample and at double costs. It now runs unchanged on trading days after 2026-12-09. None of those days existed when the rule and its review were written down.

- **Canonical record:** hourly QQQ, computed by the same function the replication uses (`noiseBandDay` in `src/intraday-replication.mjs`). Base and stress-2x costs are both kept.
- **MNQ ledger:** the same rule on archived MNQ one-minute bars, aggregated to the same hourly layout. It costs $1.50 per side: one tick plus $1 commission and fees. Only sessions with every cash-session minute present are logged. It is for watching in contract dollars and plays no part in the verdict.
- **Storage:** `records/noise-band-forward.json` is tracked in git because `runs/` is not. Days are appended only, and a session in progress is never logged. A day the provider later revises keeps its logged value, with the difference noted under `revisions`. If the rules or the review change, the record refuses further appends.
- **Review:** this happens once, on the first 250 forward days. It needs t ≥ 1.65 and a positive mean at stress-2x costs. Later days cannot re-run the test.
- **What a pass would mean:** "confirmed" earns a closer look at sizing and execution, not live trading. At a true annual Sharpe near 0.5, this review will usually fail after one year even if the edge is real.
- **Sizing:** one MNQ had a worst day near 9% of a $10,000 account over the replication sample. The lab's 1% daily-loss rule would need roughly $86,000 per contract.

Update the record with `npm run noise-band:record`, which needs network access to Yahoo. Run `npm run evidence:backfill` first if the futures worker has not been running, so the MNQ ledger has its minutes.

## Corrections after review

An independent review on 2026-12-10 found no formula errors. It did find these defects, all now fixed:

- Holidays, Sunday evenings and the session in progress were counted as trading days, inflating the sample by about 9%. Sessions now count only once their closing minute is in the archive.
- The affordability gate counted signals on both roots, so it could not exceed about 0.5. It now compares study-root entries with signal-study trades.
- The early-reject rule could reject on two losing days without correcting for multiple testing. It now needs at least 20 sessions, 30 trades and a t-statistic at or below -3.0.
- Overfitting blocks dropped up to seven days and scored idle strategies as a Sharpe of zero. Blocks now use every period and are at least five days long, and idle strategies are left out of a split's ranking.
- The drawdown gate passed when the account never traded. It is now "unknown" in that case.
- The minimum track record now re-solves the luck benchmark as the sample grows.
- One damaged archive file could block every report. It is now skipped and reported.

None of these changes can promote a strategy; the early-reject change makes rejection harder. The record is kept in `config/promotion-gates.json` under `revisions`.

## Rules of conduct

- **Declare first.** Gates, costs and strategy parameters are fixed before results are read. Changing a threshold after seeing a result invalidates the result.
- **Count every trial.** `priorSearchTrials` records the 31 candidates already tried in TradingView. Add one for every new variant, including failures. More trials raise the bar every strategy has to clear.
- **Never tune on the report.** A changed rule is a new strategy with a new trial count and a fresh sample.
- **Keep research and execution identical.** The report runs the forward worker's own code, so a backtest cannot quietly differ from what the paper account does.
- **Do not edit fingerprinted files casually.** `engine.mjs`, `strategies.mjs`, `futures-data.mjs`, `futures-observations.mjs` and `futures-lab-core.mjs` are hashed into saved runs; changing them forces a new run directory.

## Known limits

- The data is a delayed, continuous front-contract series from a public source, not exchange data. There is no order-book, queue or roll model.
- One-minute bars cannot show the order of prices inside a bar. The stop-first rule is conservative but still an assumption.
- Twenty to thirty days is one market regime. The day-count gate exists for this reason.
- The trial count covers recorded candidates only. Informal chart-watching that shaped the rules is uncounted, so the true bar is higher.
- No holiday or early-close calendar is modeled. Short sessions appear as incomplete days in the coverage figures.

## Sources

- Bailey and López de Prado, [The Deflated Sharpe Ratio](https://papers.ssrn.com/abstract=2460551) (probabilistic and deflated Sharpe ratio, minimum track record length).
- Bailey, Borwein, López de Prado and Zhu, [The Probability of Backtest Overfitting](https://papers.ssrn.com/abstract=2326253) (combinatorially symmetric cross-validation).
- Harvey, Liu and Zhu, [...and the Cross-Section of Expected Returns](https://www.nber.org/papers/w20592) (t-statistic of 3.0 under multiple testing).
- Politis and Romano, The Stationary Bootstrap, Journal of the American Statistical Association, 1994.
- Cost assumption check: [TradeStation](https://tradestation.com/pricing/exchange-execution-and-clearing-fees/) lists the MNQ exchange fee at $0.35 per side, and [Tradeify](https://intercom.help/tradeify/en/articles/10468315-trading-commission-fees) quotes about $1.82 all-in per round trip, against the lab's $2.00 plus one tick of slippage each way.
