"""Build source-auditable research cards from actual local course files; never deploy a strategy."""
import collections
import hashlib
import json
from datetime import datetime, timezone
from pathlib import Path
from pypdf import PdfReader

ROOT=Path(__file__).resolve().parents[1]
rows=json.loads((ROOT.parent/'folder-analysis/strategy-corpus.json').read_text(encoding='utf-8'))
def evidence(index,offset=0,length=600,page=None):
    source=rows[index];p=Path(source['path']);raw=p.read_bytes()
    if page:
        text=PdfReader(p).pages[page-1].extract_text() or '';locator=f'PDF page {page}'
    else:
        if raw.startswith((b'\xff\xfe',b'\xfe\xff')):text=raw.decode('utf-16')
        else:
            try:text=raw.decode('utf-8-sig')
            except UnicodeDecodeError:text=raw.decode('cp1252')
        locator=f'Transcript character offsets {offset}–{min(len(text),offset+length)} (zero-based)'
    return dict(sourceId=index,path=str(p),lesson=p.name,excerpt=text[offset:offset+length].strip(),locator=locator,page=page,sha256=hashlib.sha256(raw).hexdigest())

cards=[
dict(id='sml-preparation',course='Stockmarket Lab · DTA',title='Environment before entry',status='Preparation feature added',
 principle='Review the broad-market phase, significant levels and current catalysts before evaluating a price pattern. Refresh the watchlist each morning.',
 entry='Preparation only: identify trend, range or reversal context, relevant event times and nearby prior-session levels.',
 exit='Do not act on a setup whose invalidation has not been written down. Reassess the context when new information arrives.',
 risk='NQ/MNQ only. This dashboard checklist does not override the execution engine or its risk controls.',
 adaptation='The lessons discuss individual stocks and market internals. The desk applies the preparation process to Nasdaq futures; it does not invent unavailable ADD/TICK/TRIN readings.',
 validation='Compare preparation completeness with later journal outcomes without treating correlation as causation.',evidence=[evidence(58,10430,720),evidence(103,2300,850)]),
dict(id='sml-breakout-retest',course='Stockmarket Lab · DTA',title='Breakout, pause & retest',status='Untested NQ/MNQ candidate',
 principle='Distinguish the initial break from the retest and continuation. Inspect consolidation before the level and the quality of the retest instead of chasing an extended move.',
 entry='Draft: freeze prior cash high/low; require a completed one-minute close beyond the level, then a retest within the next five completed bars and a close back on the breakout side. One entry per level per session.',
 exit='Draft: structural stop one tick beyond the retest extreme; 2R target; flatten at 15:30 ET. Reject a stop on the wrong side or a trigger after invalidation.',
 risk='Draft risk budget $200 inclusive of modeled fees/slippage; cap 30 MNQ or 3 NQ; remaining trailing-drawdown room must also constrain size. Requires complete OHLCV bars and frozen session levels.',
 adaptation='Five bars, one-tick buffer, 2R and the session limits are lab hypotheses, not exact numerical instructions from the course. Not connected to the paper worker.',
 validation='Implement a new isolated research run; test event ordering and look-ahead prevention; evaluate only the last month. That month has already been explored, so results would remain exploratory.',evidence=[evidence(105,2960,750),evidence(105,10700,900)]),
dict(id='sml-failed-break',course='Stockmarket Lab · DTA',title='Failed break & return to range',status='Untested NQ/MNQ candidate',
 principle='A large volume bar alone does not establish directional control. Observe rejection and whether buying or selling actually follows through around the critical level.',
 entry='Draft: a bar trades beyond the prior cash high/low but closes back inside, followed by a confirming close toward the range. Use only completed bars; no inferred market-maker intent.',
 exit='Draft: stop one tick beyond the rejection extreme; target the smaller of 1.5R or the frozen range midpoint; skip if the midpoint is behind entry. Time exit after ten bars.',
 risk='No martingale or averaging down. Draft budget and caps match the research account; every additional parameter must be logged as an assumption.',
 adaptation='The course is discretionary. Candle/level rules are an OHLC research translation, not a tape-reading or stop-hunt detector.',
 validation='Audit costs and same-bar stop/target ordering before comparing with the existing range scalp. Do not select parameters from the desired daily income.',evidence=[evidence(106,30460,950)]),
 dict(id='sml-risk-plan',course='Stockmarket Lab · DTA',title='Stop first, size second',status='Hypothetical worksheet added',
 principle='Know the loss exit before entering. Position size follows the dollar risk and stop distance, rather than investing the whole account in a setup.',
 entry='Gate: a structural stop and risk budget must exist before a signal can become a simulated order.',
 exit='Predefine invalidation and intended exit management. A fill can exceed planned risk through gaps, slippage and costs.',
 risk='For a proposed futures trade, contracts = floor(available risk / per-contract stop risk including modeled costs), further limited by margin, contract cap and remaining drawdown room.',
 adaptation='The source teaches share sizing. Futures point value and contract granularity are necessary adaptations; local forward and TradingView account settings stay separate.',
 validation='Inspect zero-fill reasons, minimum feasible contract risk and margin constraints. Never force the maximum contract size just to increase trade frequency.',evidence=[evidence(117,0,950),evidence(120,0,800),evidence(121,0,520)]),
dict(id='opf-opening-range',course='OnlyPropFirms · The 2-Hour Trading Day',title='15-minute opening range',status='Existing quantified paper experiment',
 principle='Mark the opening 15-minute range and consider directional context and subsequent breaks or retests.',
 entry='Existing lab variant waits for the complete 09:30–09:45 ET range, then checks a range crossing and VWAP/EMA alignment.',
 exit='Existing quantified experiment uses its configured structural stop and target. Inspect the agent lab for the exact active rules and sizing.',
 risk='The local forward account uses $10,000 capital and $25 initial risk; the TradingView account is separate. No rules or live positions changed by this card.',
 adaptation='Mechanical VWAP/EMA filters and all sizing/time parameters belong to the lab variant. Course examples are not proof of edge.',
 validation='Continue checking completed-bar decisions and comparing rejected risk with affordable contract size. Retain the saved last-month TradingView evidence.',evidence=[evidence(304,0,1000),evidence(323,250,1000)]),
dict(id='tori-action-safety',course='Tori Trades · V2',title='Action line / safety line',status='Needs deterministic line rules',
 principle='An action-line crossing prompts consideration of an entry; the opposing safety line defines when the trade no longer remains valid.',
 entry='Candidate requires two pre-existing, timestamped trend lines with a documented anchor-selection process. A crossing alone is not enough to automate discretionary line placement.',
 exit='Safety-line crossing is the course’s exit principle. A Nasdaq adaptation must also specify bar-close versus intrabar crossing and protective stop behavior.',
 risk='Blocked from autonomous execution until line anchors, redraw rules, sizing and slippage assumptions are deterministic. No hindsight line fitting.',
 adaptation='The transcript examples include equities and higher timeframes; a one-minute Nasdaq scalp would be a new adaptation, not a faithful copy.',
 validation='Freeze anchors before future bars arrive and audit redraw events. Compare a manual annotated sample with any eventual detector.',evidence=[evidence(165,1700,1650),evidence(167,1240,1000)]),
dict(id='orderflows-delta',course='OrderFlows · Mike Valtos',title='Delta-shift confirmation',status='Blocked: true footprint data required',
 principle='The slide deck describes rapid shifts in aggressive buying versus selling, measured from traded bid/ask volume at individual prices.',
 entry='No OHLC substitute enabled. Research requires genuine per-price traded volume, aggressor-side classification and a defined delta-shift threshold.',
 exit='A quantitative invalidation, stop placement and time/target exit still need to be specified and tested. The reviewed pages describe the signal concept, not a complete mechanical strategy.',
 risk='Do not calculate footprint delta from green/red candles or total bar volume. Live top-of-book alone is not proof that the required observations exist.',
 adaptation='The lesson uses qualitative small/average/big delta categories. Numerical thresholds and Nasdaq-specific calibration remain unknown.',
 validation='Obtain an entitled suitable trade/footprint dataset, verify classification semantics, then reproduce reviewed examples before enabling a separate experiment.',evidence=[evidence(266,0,1500,page=2),evidence(266,0,1500,page=3),evidence(266,0,1200,page=6)])
]
cards.extend([
dict(id='sml-reward-risk',course='Stockmarket Lab · DTA',title='Reward/risk before a trade',status='Hypothetical worksheet added',
 principle='Choose entry, invalidation and a plausible chart-based profit objective before evaluating size. The lesson prefers at least two units of potential gross reward for one unit of risk.',
 entry='Preparation only: write the intended entry and structural stop, then check whether the chart offers enough room to the target. A ratio alone is not an entry signal.',
 exit='The stop defines the proposed loss exit; the target defines a scenario, not a promise. Compare the planned exit with the eventual realized exit.',
 risk='The main desk worksheet shows gross reward/risk and a separate cost-adjusted ratio. Two-sided fees and adverse slippage reduce the target scenario and increase the modeled stop loss.',
 adaptation='The 2:1 preference is in this SML lesson; it is not a universal requirement for the other courses or active strategies. Futures multipliers, contract caps, a trailing equity floor and two-sided cost estimates are explicit lab adaptations. Margin and other exposure are not included.',
 validation='Check the worksheet against hand calculations and boundary cases. A high reward/risk ratio without a credible hit rate does not establish positive expectancy. Do not change deployed targets to satisfy this card.',
 evidence=[evidence(116,1500,850),evidence(116,5200,1050)]),
dict(id='sml-journal-review',course='Stockmarket Lab · DTA',title='Review the plan, not only the P&L',status='Source-linked review guide',
 principle='Journal every trade, including losses. Record entry/exit times, size, stop and target, commissions, reasons for entry, trade rating and why the realized outcome differed from the plan.',
 entry='Before a simulated entry, preserve the setup identifier, direction, time, intended stop, target and planned risk. This is a review convention, not a new signal.',
 exit='After closing, compare actual exit timing and net outcome with the plan. Distinguish rule violations from normal losses, price gaps or modeled execution costs.',
 risk='Review planned risk versus realized loss and the contribution of fees. A profitable trade can still violate a plan; a losing trade can follow it correctly.',
 adaptation='The source uses shares and options examples. The lab keeps futures contracts and point values instead of the options multiplier. Narrative trade ratings remain human annotations; the app does not invent them.',
 validation='Use the existing paper journal and saved TradingView trade evidence to audit a sample. Do not relabel a loss as a discipline failure without an observed rule violation.',
 evidence=[evidence(67,3800,950),evidence(67,5300,950)]),
dict(id='opf-replay-review',course='OnlyPropFirms · The 2-Hour Trading Day',title='Chart replay versus quantified evidence',status='Research review protocol',
 principle='The backtesting lesson reviews recent opening-range, flag, VWAP and prior-level interactions, asks what happened after the break or retest, and recommends replay away from the pressure to trade.',
 entry='Research protocol: freeze the hypothesis before revealing the next bar. Record all eligible triggers and rejections, not only visually attractive examples.',
 exit='Log the originally planned stop/target and the bar-by-bar outcome. Separately label a hindsight alternative instead of replacing the original trade.',
 risk='Review costs, missed fills and drawdown alongside net P&L. Extra chart examples do not provide additional independent samples when they reuse the same month.',
 adaptation='The instructor describes a discretionary visual review, not a statistically controlled test. Frozen parameters, chronological replay, rejection logs and explicit exploratory labels are lab research safeguards. Only the requested last month is used for historical tests.',
 validation='The already-inspected month cannot be called untouched validation. The desk preserves baseline, subperiod and cost/fill tests separately and does not promote a visually appealing result into live execution.',
 evidence=[evidence(325,0,1050),evidence(325,5450,950)])
])
cards.extend([
dict(id='robotwealth-research-method',course='Robot Wealth · Trade Like A Quant',title='Hypotheses before optimization',status='Source-linked research protocol',
 principle='Expose assumptions, make a testable hypothesis and try to disprove it. The simulation lesson emphasizes trading-cost trade-offs and parameter stability rather than searching for arbitrary rules that improve a backtest.',
 entry='Research gate only: describe the proposed effect, the necessary observations and the conditions that would count against it before running another comparison. This card supplies no new entry signal.',
 exit='Research invalidation: record failed hypotheses and sensitivity to costs or parameters. Preserve the original result rather than replacing it with a better-looking variant.',
 risk='The existing last-month sample has already been inspected. Additional variants and subperiod checks remain exploratory and cannot establish a reliable daily income.',
 adaptation='The PDFs discuss equity risk premia, ETF portfolios and crypto research. Frozen NQ/MNQ hypotheses, chronological tests and promotion gates are lab applications of the research process, not strategies or numerical thresholds specified by these pages.',
 validation='Review baseline, cost stress and parameter sensitivity separately. Prefer the smallest test capable of disproving an idea; do not search until a desired profit target appears.',
 evidence=[evidence(236,0,1600,page=5),evidence(237,0,1300,page=2),evidence(237,0,900,page=17)]),
dict(id='robotwealth-portfolio-constraints',course='Robot Wealth · Trade Like A Quant',title='Independent agents are not a shared portfolio',status='Portfolio research remains separate',
 principle='Judge the whole system against its objectives and practical constraints instead of relying on one component. The portfolio examples scale exposure and then examine the combined result and buying-power limits.',
 entry='Research prerequisite only: align strategy observations and overlapping positions on a common timeline before proposing a combined paper portfolio. Independent saved backtests cannot simply be added together.',
 exit='A combined experiment would need explicit aggregate exposure, loss-halt and exit rules. These are not defined or enabled by this research card.',
 risk='NQ and MNQ share Nasdaq-100 exposure. Several differently named agents can still take the same directional risk. Current local and TradingView portfolios remain independent, with their own settings and histories.',
 adaptation='The source uses diversified strategies and volatility-scaling examples. Its illustrative percentages are not copied into the Nasdaq accounts, and portfolio volatility is not a substitute for the user’s trailing-dollar drawdown limit.',
 validation='Before any future combined run, test simultaneous positions, fees, margin, correlated losses and the exact trailing-equity path. This card does not claim that combining the current agents improves performance.',
 evidence=[evidence(237,0,1300,page=18),evidence(237,0,1450,page=19),evidence(237,0,1300,page=30)])
])
cards.extend([
dict(id="sml-level-context",
 course="Stockmarket Lab · DTA",
 title="A level is an area, not an entry",
 status="Source-linked preparation guide",
 principle="Treat support and resistance as areas that can hold, break or produce a false break. The lesson repeatedly says a touch alone is insufficient and asks for price-action confirmation and market context.",
 entry="Preparation only: mark the observed reference, distinguish it from a discretionary surrounding area, and write the confirmation needed before considering an entry. The main desk high/low lines are exact observed prices; they do not automatically define the width of a tradable zone.",
 exit="The lesson places a protective stop beyond support in its long example and asks for room around the area. It does not provide a universal tick offset or zone-width formula. Any futures rule must specify its invalidation before entry.",
 risk="A repeated touch does not guarantee either a bounce or a break. The source discusses order absorption as a possible explanation; OHLCV alone does not verify hidden orders or institutional intent.",
 adaptation="Applying stock-chart context to NQ/MNQ is a research adaptation. Prior cash and overnight highs/lows are already shown; automatic zone detection, fixed buffers and entry confirmation are not introduced by this card. Transcript wording is noisy, so only repeated, clear principles are retained.",
 validation="Annotate levels and area boundaries before revealing subsequent bars. Log holds, breaks, failed breaks and no-trade cases; do not redraw a zone after seeing the result. No new execution rule or profitability claim.",
 evidence=[evidence(86,5830,800),evidence(86,7900,850),evidence(86,10580,1050)]),
dict(id="sml-vwap-session-context",
 course="Stockmarket Lab · DTA",
 title="VWAP needs a defined session and coverage",
 status="Context only · source wording is noisy",
 principle="The short VWAP lesson presents a volume-weighted intraday reference and treats price above or below it as directional context. It does not establish a complete entry, stop and target system.",
 entry="Context only: record the session anchor, price/volume basis and observed-bar coverage before interpreting a VWAP crossing. A crossing by itself is not promoted to a new signal.",
 exit="No complete exit or invalidation rule can be recovered from this lesson. Existing agents keep their explicit structural stops and target rules; this card does not replace them.",
 risk="Missing bars and the choice of session anchor change the calculated reference. The overnight lab displays an observed-bar VWAP with missing minutes excluded. It cannot establish who is buying or selling.",
 adaptation="The transcript repeatedly mistranscribes the indicator name and formula. No exact formula or institutional-flow detector is inferred from that wording. The 18:00 ET anchor, bar-based calculation, coverage counts and current confirmation filters are explicit lab choices, not numerical rules supplied by the source.",
 validation="Compare a future entitled dataset using the same session and price basis before claiming agreement with an external chart. Until then retain the observed-bar and delayed-data labels. No new candidate is enabled.",
 evidence=[evidence(114,0,760),evidence(114,760,950)]),
dict(id="opf-confirmed-flag-entry",
 course="OnlyPropFirms · The 2-Hour Trading Day",
 title="Flag break, close, then optional pullback",
 status="Unimplemented scalp research candidate",
 principle="The timing-entry lesson aligns a flag with the broader trend. Its short example waits for a two-minute candle to close through nearby structure, then enters on a small push back; later examples also describe direct breaks of previous candle highs.",
 entry="Source pattern: identify the existing trend and flag, then require the chosen break or close confirmation. Before a new test, select either next-bar entry after a confirmed close or a defined pullback entry and freeze that choice; do not combine whichever entry looks better in hindsight.",
 exit="The example takes partial profits into nearby lows/support and trails a remaining contract. The initial protective stop, partial allocation, retracement tolerance and time exit are not fully specified in this transcript and must be defined before a mechanical test.",
 risk="Worked chart prices and changing example contract counts are not universal NQ/MNQ sizing rules. A one-contract local account cannot copy partial exits; any partial-exit experiment must remain separate and respect its own account limits.",
 adaptation="The existing quantified Flag agent uses its documented one-minute, ATR/VWAP/EMA and next-bar assumptions. The course example uses multiple chart timeframes and discretionary retest selection. A two-minute close/pullback variant is a new research candidate, not an update to the active overnight agent.",
 validation="First freeze bar aggregation, signal timing, pullback expiry, stop and exits; test missing-bar handling and the order of confirmation versus entry. Then compare only the requested last month as exploratory research, with costs and rejected fills retained. No backtest result is claimed.",
 evidence=[evidence(310,400,1200),evidence(310,1880,1350),evidence(310,6150,1050)])
])
cards.extend([
dict(id='sml-structure-trailing-exit',course='Stockmarket Lab · DTA',title='Move a stop when the structure changes',status='Unimplemented exit research candidate',
 principle='The stop-adjustment lesson places the loss exit where the trade idea would be wrong, then asks for a new meaningful invalidation level before moving it. A small favorable price move alone is not a sufficient reason to tighten the stop.',
 entry='Exit research only: retain the original entry signal, initial stop and timestamp. The exit lesson asks traders to plan their response to a target, a stop, a stalled trade and a changing reward/risk balance before those situations occur.',
 exit='Course principle: reassess the next structural invalidation level and the remaining room to the target. Candidate lab translation: confirm a new level on completed bars, make a tighter stop effective only on a subsequent bar, and never loosen the existing stop. Exact level detection, buffer and expiry rules still need specification.',
 risk='The source contrasts placed stops with mental stops and warns that beginners may not follow mental stops. A profitable-looking stop level does not guarantee a fill or net profit. Preserve costs, gaps and the original loss budget; this card does not modify an active stop.',
 adaptation='The examples use stocks and options across intraday and daily charts. The one-way stop rule, completed-bar confirmation and next-bar activation are explicit lab proposals. No options premium, numerical stock example, discretionary uncertainty or claimed market-maker intent becomes an NQ/MNQ signal. The transcript is noisy; no exact pivot algorithm can be recovered.',
 validation='Define the unresolved structural rules before an isolated run. Compare exits on the same entry sample; test a stop touched before confirmation, gaps across the old stop and missing bars. Preserve each original result. A more favorable hindsight exit is not evidence that a new rule would have been known in time.',
 evidence=[evidence(64,5450,1200),evidence(64,1400,1250),evidence(63,10000,1300)]),
dict(id='opf-premarked-targets',course='OnlyPropFirms · The 2-Hour Trading Day',title='Mark the first target before entering',status='Unimplemented target research candidate',
 principle='The exit-planning lesson looks left for earlier support/resistance, prior-day lows or a relevant gap, and checks the planned reward against the stop distance. It treats those levels as possible targets rather than guaranteed destinations.',
 entry='Preparation only: identify the entry setup and initial stop, then record a first target that was already visible before entry. The source uses an opening-range/flag short and a VWAP-related long; it does not recommend buying a VWAP touch without confirmation.',
 exit='Course examples take some profit into an earlier level and may manage a remainder toward the next level if momentum continues. A future mechanical variant must freeze the target-selection priority, partial quantities, continuation trigger and final time exit; the transcript leaves these discretionary.',
 risk='The worked short discusses roughly 30 points of risk and 60 points of reward. Those chart numbers are not universal stops or targets. A one-contract portfolio cannot take a fractional-contract partial exit, and extra contracts must not be added merely to imitate the example.',
 adaptation='A premarked NQ/MNQ target ladder would be a new research experiment. The QQQ gap cited by the instructor cannot be copied as a futures price level. Session definitions, eligible levels, tie-breaking, minimum net reward/risk and fill timing remain quantitative assumptions, not recovered course rules.',
 validation='First specify and freeze levels using only information available at the signal. Compare a full exit at the first target with a separately defined management variant on identical entries; include fees, slippage, missed fills and stop/target ordering. Any last-month comparison remains exploratory. No backtest or deployment is claimed.',
 evidence=[evidence(313,370,1050),evidence(313,1970,1300),evidence(313,6070,1250)])
])
cards.extend([
dict(id='sml-gap-context',course='Stockmarket Lab · DTA',title='A cash gap is a reference, not a promise',status='Source-linked preparation guide',
 principle='The lesson distinguishes common, continuation, exhaustion and breakaway gaps. It repeatedly rejects the idea that every gap must fill, asking what preceded the move, what catalyst is known and how price behaves at surrounding levels.',
 entry='Preparation only: record the previous cash-session close and the observed 09:30 ET open in the same instrument. Before that open, the desk shows displacement rather than a completed opening gap. A gap direction by itself is not an entry trigger.',
 exit='The examples wait for price-action confirmation around a level before considering a continuation or reversal. The transcript does not supply a deterministic gap classifier, universal stop distance, fill deadline or complete exit rule.',
 risk='A gap can continue away from the reference or remain unfilled. No same-day fill probability is established by these examples. A known catalyst is context; it does not prove an entry has positive expectancy.',
 adaptation='The source uses stock charts and regular-session gaps, with noisy transcription. Nasdaq futures trade beyond the cash session, so this cash-reference difference is not evidence that no futures traded between the two prices. Do not copy an equity or QQQ price into an NQ/MNQ target, treat cash close as official settlement, or infer hidden liquidity from OHLC bars.',
 validation='For a future isolated study, freeze the session, reference, gap definition and outcome horizon before inspecting later bars. Count unfilled and continuing gaps as well as fills; keep partial coverage, holidays and contract-roll ambiguity visible. Any test using the already explored last month remains exploratory. No new classifier or entry is deployed.',
 evidence=[evidence(88,800,950),evidence(88,9900,850),evidence(88,14964,1050)]),
dict(id='opf-gap-fill-evidence',course='OnlyPropFirms · The 2-Hour Trading Day',title='Gap fill: confirmation before the target',status='v2 synthetic audit · limitations found',
 principle='The detailed lesson marks the prior cash close against the 09:30 open, then uses the gap as a possible destination when a directional break develops. It explicitly says that a gap need not fill that day; the short introductory slogan is not a guarantee.',
 entry='Source short examples combine an opening low or 15-minute opening-range break with directional context, including VWAP. The existing lab agent instead requires a gap of at least one ATR, a three-bar range break toward the prior close, VWAP/EMA agreement and at least 2R room. Those numerical filters are lab assumptions, not verbatim course rules.',
 exit='The source takes profit or protects gains near the prior close/pivot and notes that a reversal can follow a fill. It does not require an automatic reverse trade. The local variant targets its stored prior-close reference and keeps its configured structural stop and time exit; partial exits are not implemented.',
 risk='The transcript gives an unsourced approximate same-day fill percentage without a dataset, period or gap definition. It is not used as a hit-rate assumption or profitability claim. The one-contract paper account keeps its own risk and margin checks; the instructor\'s confidence or large point examples do not authorize more size.',
 adaptation='The source illustrates QQQ and Nasdaq charts, including a two-minute entry example. The active one-minute lab compares its observed 09:30 open with a stored earlier 15:59-minute close; this is a cash-reference proxy, not exchange settlement. Its morning window stays unchanged even though other agents run overnight. A gap remains context until the actual entry and risk checks pass.',
 validation='The November 4 v2 audit ran nine artificial MNQ short-side observation cases: five met the proposed strict first-fill criteria; four did not. Signals remained possible with a two-weekday-old close, only one prior-session bar, an earlier target touch or an earlier target crossing followed by reopening. These are reproducible synthetic limitations, not observed live trades or a profitability test. Inspect the gap agent in the main desk for the case table and code-match status. Define and test a separate version before changing first-fill semantics; the active run is unchanged.',
 evidence=[evidence(301,0,528),evidence(302,0,1100),evidence(302,2110,1050),evidence(302,5530,1200),evidence(302,6810,1100)])
])
cards.extend([
dict(id='sml-moving-average-context',course='Stockmarket Lab · DTA',title='Moving averages: context, not forecasts',status='Unimplemented filter research',
 principle='The lesson describes averages as summaries of past prices for trend and level context. It contrasts a faster-reacting exponential average with a slower simple average, while warning that an earlier response can also produce earlier false signals.',
 entry='Research candidate only: evaluate a predeclared moving-average context filter alongside one fixed entry setup. An average touch or cross alone is not a complete source-backed entry strategy. Period, price input, timeframe and confirmation rule must be fixed before testing.',
 exit='The source mentions averages as possible support/resistance and stop-placement context, but gives no complete mechanical exit in this lesson. A test must retain a separately defined initial invalidation, target and time exit; it cannot redraw the stop to rescue a losing trade.',
 risk='No preferred average or profitable NQ/MNQ period is established. The lesson\'s statement about low-volatility stocks is an instructor claim, not evidence of a Nasdaq futures advantage. Existing agent filters and risk settings stay unchanged.',
 adaptation='The transcript is noisy, including conflicting 15/50-day wording and muddled labels in the chart comparison. It discusses daily stock charts and short intraday examples; those periods are not automatically one-minute futures settings. Aggregation, missing-bar handling, EMA seeding, warm-up and next-bar effectiveness are unresolved lab conventions.',
 validation='Freeze one comparison, its sampling and warm-up before implementing a separate experiment. Check that only completed, correctly ordered bars affect the filter and never interpolate missing prices. Evaluate costs, drawdown and rejected setups as well as trade count. The already explored last month remains exploratory; no backtest or deployment is claimed.',
 evidence=[evidence(112,0,1050),evidence(112,2380,760),evidence(112,3220,900)]),
dict(id='opf-morning-map',course='OnlyPropFirms · The 2-Hour Trading Day',title='Morning map before the first entry',status='Source-linked preparation guide',
 principle='The morning lesson starts with the economic calendar, overnight movement and daily-chart context, then reviews other markets, pivot/VWAP areas, the potential cash gap and conditional paths to nearby targets. Preparation precedes choosing an entry.',
 entry='Preparation sequence: verify event times and data coverage; mark available same-instrument levels; write a bullish and bearish conditional path with invalidation; wait for the chosen setup to complete. In the opening-range example, the first 09:30–09:45 ET candle must finish before that range is used. This does not restrict the separate overnight experiments.',
 exit='Premark plausible targets and the point where the idea fails. The instructor waits through the example\'s scheduled release instead of chasing an earlier missed move. The lesson does not define a universal news blackout duration, stop distance or exit algorithm; none is added to execution.',
 risk='The lesson\'s micro-contract counts, daily loss examples and income aspirations are not sizing instructions or expected daily profit. A separate OPF risk lesson asserts a tiny chance of an account deficit without evidence. That probability and its broker-liquidation reassurance are not adopted: CFTC and NFA guidance explain that futures losses can exceed the initial investment or expected commitment (official links below).',
 adaptation='The August 13 event times and chart prices are historical course examples, not today\'s calendar. The desk has delayed NQ/MNQ references and a partial BLS/BEA calendar; daily Treasury observations do not replace live DXY/ES quotes or a verified daily-trend/pivot feed. No cross-market direction, catalyst effect or news-safe trading window is inferred when those inputs are absent. Existing checklist answers and active agent windows remain unchanged.',
 validation='Before the 08:00 and 09:15 brief reviews, check source age, missing session minutes and unavailable event coverage. An incomplete calendar is not an all-clear. A future event-window filter needs frozen release timestamps, revision handling and a separately versioned test; do not retroactively edit the paper journal or use the course\'s predicted chart outcome as validation.',
 evidence=[evidence(285,523,1000),evidence(285,5250,1250),evidence(285,12708,950),evidence(285,16500,1000),evidence(285,20264,900),evidence(316,0,1000)],
 references=[dict(title='CFTC · Basics of Futures Trading',url='https://www.cftc.gov/LearnAndProtect/AdvisoriesAndArticles/FuturesMarketBasics/index.htm',note='Independent risk context: losses can exceed the initial investment. Checked November 4, 2026.'),dict(title='NFA · Investor Best Practices',url='https://www.nfa.futures.org/investors/investor-resources/files/investor-best-practices.html',note='Independent risk context: leverage can create obligations above the amount expected to be committed. Checked November 4, 2026.')])
])
counts=collections.Counter(x.get('course','Unknown') for x in rows)
unavailable=evidence(225,0,0)
gaps=[dict(sourceId=225,path=unavailable['path'],sha256=unavailable['sha256'],reason='The file named Trading Too Big - Sizing and Volatility Trade-Offs contains promotional text and a no-content marker, not the lesson. No sizing rule was inferred from its title. Research-methodology and portfolio concepts were separately reviewed from the course PDFs; the specific missing lesson remains unavailable.')]
result=dict(generatedAt=datetime.now(timezone.utc).isoformat(),cards=cards,coverage=[dict(course=k,documents=v) for k,v in counts.most_common()],researchGaps=gaps,
 note=f'{len(rows)} documents indexed in the existing library. Selected actual SML, OPF and Tori transcripts and OrderFlows and Robot Wealth PDF pages were revisited, including SML reward/risk, journaling, level context, VWAP coverage, structural exits, gap context and moving averages; OPF replay, entry timing, premarked targets, gap-fill confirmation, the morning game plan and unsupported risk claims; and Robot Wealth hypothesis testing and portfolio constraints. Counts describe indexed coverage, not a claim that every page was re-reviewed tonight. Course statements are educational evidence, not verified profitability. Other courses remain in the existing 53-agent catalog and research backlog.')
(ROOT/'data/course-desk-library.json').write_text(json.dumps(result,indent=2,ensure_ascii=False),encoding='utf-8')
print(f'Built {len(cards)} evidence-linked cards from actual source files.')
