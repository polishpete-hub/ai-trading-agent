# Morning Desk overnight implementation

Deadline: November 4, 2026, 08:00 America/New_York (13:00 UTC). Product brief: `morning-desk-request.txt`. Scheduled engineering follow-up: `morning-desk-overnight-build`, on the half hour through the deadline. Keep the app and computer running. Stop engineering at the deadline; the product's configured briefing jobs may continue.

## Verified baseline, November 3 at approximately 22:45 ET

- Existing Node application, loopback dashboard on port 8765, five deterministic delayed-data paper experiments, four footprint definitions waiting, and separate TradingView backtest reports.
- 57 tests pass. Active worker PID 65860, dashboard PID 82688 at audit. Recheck exact process command before stopping any process.
- Public NQ/MNQ data currently approximately ten minutes delayed. Each stored history is capped at 1,600 bars, the displayed chart at 180. No morning session-level/briefing/calendar/news collector exists.
- Correction after inspecting the full refresh path: `web/app.js` already clears its error banner in `load()` after recovery; no defect or fix is claimed.
- Native v4 tests use $50k/$200 planned risk/$2k trailing limit/30 MNQ or 3 NQ ceilings. Local forward portfolios remain $10k/$25 initial risk with independent histories. Preserve both.
- Research records, user drawings, source files and existing uncommitted work must remain intact. No live orders, new broker connections or risk changes.

## Stages

1. Establish a separate Morning Desk state/collector, source manifest, New York time/session calculations, precise coverage/freshness and a deterministic source-linked briefing. Preserve raw source timestamps and provenance. Use observed closed bars, not invented settlement prices.
2. Add supported official news/RSS, BLS calendar, BEA schedule, official public statements and safe normalization/dedup/correction handling. Explicitly identify unavailable earnings, speech and direct-social coverage; no fabricated feed access. Other-market context is read-only.
3. Make Morning Desk the landing view; retain the existing paper lab under `/lab` and all historical routes. Responsive, accessible interface with preparation, levels/scenarios, economic events, news filters, changes and agent reasoning.
4. Add configurable 08:00 and 09:15 ET brief generation, durable once-per-slot scheduling, in-app alert filters/countdowns/quiet periods/deduplication and preparation checklist. Persist settings and state atomically. Keep credentials server-side; do not purchase providers or acquire credentials.
5. Verify DST/session boundaries, incomplete data, stale feeds, source failures, duplicates/corrections, safe links/content, restart recovery and browser workflow. Audit execution and zero-fill explanations without changing active implementation fingerprints. Update setup and delivery docs.
6. Subsequent bounded overnight cycles should address verified gaps, improve reliability and inspect morning readiness. Avoid repeated unchanged tests, unbounded strategy optimization, unrelated refactors or fabricated news.
7. Added user requests: revisit the actual Stockmarket Lab and other course evidence; expose source-linked setup cards, preparation checklists and explicitly untested strategy candidates. Preserve the distinction between original course rules and Nasdaq adaptations. Keep footprint/tape setups blocked without their required data.
8. Added user request: investigate live Nasdaq data. TradingView account checked November 3 at 22:57 ET: Premium through December 1; no active extra market-data package listed; MNQ chart explicitly ten minutes delayed. Research read-only TradingView MCP access (new official beta), CME add-on for charts, and a dedicated streaming provider. Do not infer live entitlement from Premium, buy a subscription, or grant new account permissions automatically. Dashboard remains delayed until an authenticated, entitled source is verified.

## Data conventions

- Main trade date rolls forward at 18:00 ET; morning preparation uses the next weekday on evenings/weekends. Cash reference window is 09:30–16:00 ET, explicitly not official futures settlement. Holidays/short sessions must show coverage gaps rather than invented completeness.
- Overnight is 18:00 ET on the preceding calendar day through 09:30 ET on the selected trade date. Premarket is 04:00–09:30 ET. Opening gap is unavailable until an observed 09:30 opening bar; before that, label displacement versus the prior reference close.
- Distinguish ingestion freshness from source publication/market time. A successful fetch does not make an old item or delayed quote live.
- Facts, calculations and conditional interpretation remain separate. Technical scenarios require observed reference levels and do not place orders.

## Validation and delivery

Use fixtures only in tests, never as runtime fallback data. Test material behavior, then inspect the complete browser → API → collected state → rendered response. Save screenshots. Final delivery at 08:00 should state changes, verification, missing integrations, and next three priorities. Report only meaningful milestones or required attention in interim scheduled runs.

## Latest authorized execution scope — November 4, 01:02 ET

The user's direct request now authorizes overnight NQ/MNQ delayed-data paper testing. Active config is config/futures-lab.json (v2), run runs/futures-extended-v2; the prior morning-only config and results are preserved separately. Flag, VWAP reclaim and Yellow Line use the explicit lab-adaptation window 18:00–16:00 next day ET with a session boundary at 18:00. Opening-range and gap-fill keep their cash-session rules, and footprint agents remain blocked. Keep entries unpaused and all monetary risk limits unchanged. Preserve the new implementation hash 7c71477ee8981c69018d244f9e61c3ffb481d7e0b04b14427a184e5bd4ad111c and do not mix old/new results. Observed VWAP coverage must disclose missing minutes. This user-authorized change supersedes earlier morning-only execution assumptions; it does not authorize live orders, brokers or new subscriptions. See worklog and runs/futures-extended-v2/verification-20261104.json for 110 passing tests and actual browser/runtime verification. The 08:00 ET improvement deadline remains unchanged.

Operational amendment, November 4 at 02:13 ET: a reproduced Windows atomic-save failure was repaired with bounded sharing-error retries in src/runtime.mjs. Trading rules, risk and run fingerprint remain unchanged; the storage-code amendment and hashes are archived under runs/futures-extended-v2/maintenance/20261104-atomic-retry. Full validation is now 114 passing tests. Current service PIDs are recorded in the latest worklog; recheck commands before any future stop.
