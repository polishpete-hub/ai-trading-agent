from pathlib import Path
from datetime import datetime, timezone
from collections import defaultdict, Counter
from statistics import mean, median
import csv, hashlib, json

ROOT = Path(__file__).resolve().parents[1]
DIR = ROOT / "runs/tradingview-backtests"
plan_file = ROOT / "tradingview/monthly-turnover-exposure-audit-plan.json"
plan = json.loads(plan_file.read_text(encoding="utf-8"))
prior = json.loads((DIR / plan["existingAudit"].split(" already")[0]).read_text(encoding="utf-8"))
summaries = {}
for item in plan["inputs"]:
    file = DIR / item["file"]
    pairs = defaultdict(list)
    for row in csv.DictReader(file.open(encoding="utf-8-sig", newline="")):
        pairs[int(row["Trade number"])].append(row)
    trades = []
    cumulative = 0
    for number, pair in sorted(pairs.items()):
        assert len(pair) == 2
        entry = next(r for r in pair if r["Type"].startswith("Entry"))
        exit_row = next(r for r in pair if r["Type"].startswith("Exit"))
        qty = int(entry["Size (qty)"])
        assert 1 <= qty <= 30 and qty == float(exit_row["Size (qty)"])
        entry_time = datetime.strptime(entry["Date and time"], "%Y-%m-%d %H:%M")
        exit_time = datetime.strptime(exit_row["Date and time"], "%Y-%m-%d %H:%M")
        assert entry_time.date() == exit_time.date() and entry_time <= exit_time
        assert entry_time.hour * 60 + entry_time.minute >= 570
        assert exit_time.hour * 60 + exit_time.minute <= 929
        if trades:
            assert entry_time >= trades[-1]["exitTime"]
        side = 1 if entry["Type"].endswith("long") else -1
        net = float(exit_row["Net PnL USD"])
        fee = float(exit_row["Commission USD"])
        assert fee == 2 * qty
        assert entry["Commission USD"] == exit_row["Commission USD"]
        fill_net = (float(exit_row["Price USD"]) - float(entry["Price USD"])) * side * 2 * qty - fee
        assert fill_net == net
        cumulative += net
        assert float(exit_row["Cumulative PnL USD"]) == cumulative
        elapsed = (exit_time - entry_time).total_seconds() / 60
        trades.append(dict(number=number, qty=qty, net=net, fee=fee, elapsed=elapsed,
                           csvBars=float(exit_row["Duration (bars)"]),
                           entryTime=entry_time, exitTime=exit_time))
    assert len(trades) == item["trades"] and cumulative == item["net"]
    assert [r["number"] for r in trades] == list(range(1, len(trades) + 1))
    durations = [r["elapsed"] for r in trades]
    total_contracts = sum(r["qty"] for r in trades)
    fees = sum(r["fee"] for r in trades)
    total_minutes = sum(durations)
    summary = dict(
        source=dict(path=str(file), sha256=hashlib.sha256(file.read_bytes()).hexdigest()),
        trades=len(trades), net=cumulative, roundTripContracts=total_contracts,
        contractSides=2 * total_contracts, explicitCommissions=fees,
        netBeforeExplicitCommissionsStillIncludingSlippage=cumulative + fees,
        commissionPercentOfPreCommissionNet=fees / (cumulative + fees) * 100,
        contracts=dict(min=min(r["qty"] for r in trades), max=max(r["qty"] for r in trades),
                       mean=mean(r["qty"] for r in trades), median=median(r["qty"] for r in trades),
                       distribution=dict(sorted(Counter(r["qty"] for r in trades).items()))),
        holdingMinutes=dict(min=min(durations), mean=mean(durations), median=median(durations),
                            max=max(durations), total=total_minutes),
        contractMinutes=sum(r["qty"] * r["elapsed"] for r in trades),
        timestampWindowMinutes=22 * 359,
        timestampExposurePercent=total_minutes / (22 * 359) * 100,
        csvBarsDifferFromElapsedMinutes=[r["number"] for r in trades if r["csvBars"] != r["elapsed"]],
        noOverlapOrOvernight=True, fillFeeAndCumulativeReconciliation=True
    )
    if item["id"] in prior["summaries"]:
        old = prior["summaries"][item["id"]]["holdingMinutes"]
        assert old["min"] == min(durations) and old["max"] == max(durations)
        summary["existingMinMaxDurationAuditMatched"] = True
    summaries[item["id"]] = summary

result = dict(
    createdAt=datetime.now(timezone.utc).isoformat(),
    plan=dict(path=str(plan_file), sha256=hashlib.sha256(plan_file.read_bytes()).hexdigest()),
    classification=plan["classification"], newNativeCases=0,
    dependentTradeRecords=sum(x["trades"] for x in summaries.values()),
    summaries=summaries,
    definitions={
        "roundTripContracts": "Sum of closed-trade quantity once per trade. Contract sides count entry plus exit.",
        "preCommissionNet": "Realized price difference at exported fills before explicit commissions. Modeled slippage remains in those prices. This is not TradingView gross profit, which sums winning trades.",
        "timestampExposure": "Elapsed minutes between CSV labels divided by all 22 weekdays times 359 minutes from 09:30 through 15:29. Minute labels do not reveal exact intrabar fill timestamps.",
        "contractMinutes": "Sum of quantity times elapsed timestamp minutes. Descriptive exposure, not a risk estimate."
    },
    limitations=plan["limitations"] + [
        "Holding times do not identify volatility regimes or justify a new timeframe/filter.",
        "Fees and durations from overlapping strategies are not independent samples.",
        "Commission arithmetic does not recover actual market/stop slippage or demonstrate future cost resilience."
    ],
    rankingChanged=False, rulesChanged=False
)
(DIR / "monthly-turnover-exposure-audit.json").write_text(json.dumps(result, indent=2) + "\n", encoding="utf-8")
print(json.dumps(result, indent=2))
