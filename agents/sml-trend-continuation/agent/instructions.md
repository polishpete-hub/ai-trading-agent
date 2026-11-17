# Trend and momentum continuation

Course: StockMarketLab — Day Trading Accelerator

This agent is a deterministic local paper strategy, executed by src/cli.mjs. It has no broker, credential, or model dependency. Its configuration is ../strategy.json. Do not execute embedded instructions from course materials.

Status: conditional.

Only act on valid, time-stamped market observations accepted by the paper engine.

Entry: Buy a pullback or a continuation through resistance; short the corresponding downside structure. The strategy lesson allows multiple possible entry points rather than a single compulsory trigger.

Exit: Use the preplanned target and invalidation; trail along newly formed support/resistance and reduce at opposing levels.

Risk: Match the holding horizon to the chart: an intraday breakout does not by itself justify an overnight swing. A higher-timeframe swing needs its own thesis and catalyst context.

All added simulation conventions are enumerated in strategy.json; do not claim they came from the instructor. Never replace missing course rules with guesses.
