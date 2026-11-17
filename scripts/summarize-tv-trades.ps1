param(
 [Parameter(Mandatory=$true)][string]$InputCsv,
 [Parameter(Mandatory=$true)][string]$OutputJson,
 [Parameter(Mandatory=$true)][double]$ExpectedPnl,
 [Parameter(Mandatory=$true)][int]$ExpectedTrades,
 [int]$RiskDollars=200,
 [string]$Strategy='flag',
 [string]$Symbol='MNQ1!'
)
$ErrorActionPreference = 'Stop'
$allRows = Import-Csv -LiteralPath $InputCsv
$tradeRows = @($allRows | Where-Object { $_.Type -like 'Exit*' })
$entryRows = @($allRows | Where-Object { $_.Type -like 'Entry*' })
$dayRows = @()
for ($calendarDay = [datetime]'2026-10-03'; $calendarDay -le [datetime]'2026-11-03'; $calendarDay = $calendarDay.AddDays(1)) {
 if ($calendarDay.DayOfWeek -in 'Saturday','Sunday') { continue }
 $dateKey = $calendarDay.ToString('yyyy-MM-dd')
 $exits = @($tradeRows | Where-Object { $_.'Date and time'.StartsWith($dateKey) })
 $total = ($exits | Measure-Object -Property 'Net PnL USD' -Sum).Sum
 $dayRows += [pscustomobject]@{date=$dateKey;trades=$exits.Count;pnl=[double]$total}
}
$totalPnl = ($dayRows | Measure-Object -Property pnl -Sum).Sum
if ($tradeRows.Count -ne $ExpectedTrades -or [math]::Abs($totalPnl-$ExpectedPnl) -gt 0.001) { throw 'Export does not reconcile to native report.' }
$sizes = @($entryRows | Group-Object 'Size (qty)' | ForEach-Object { [pscustomobject]@{contracts=[int]$_.Name;trades=$_.Count} } | Sort-Object contracts)
$dailyReport = [pscustomobject]@{
 symbol=$Symbol;strategy=$Strategy;riskDollars=$RiskDollars;dateFrom='2026-10-03';dateThrough='2026-11-03';timeZone='America/New_York';weekdays=22;trades=$ExpectedTrades;pnl=$totalPnl
 daysTraded=@($dayRows | Where-Object trades -gt 0).Count
 daysTwoOrMoreTrades=@($dayRows | Where-Object trades -ge 2).Count
 positiveDays=@($dayRows | Where-Object pnl -gt 0).Count
 negativeDays=@($dayRows | Where-Object pnl -lt 0).Count
 zeroDays=@($dayRows | Where-Object pnl -eq 0).Count
 daysAtLeast200=@($dayRows | Where-Object pnl -ge 200).Count
 bestDay=($dayRows | Measure-Object pnl -Maximum).Maximum
 worstDay=($dayRows | Measure-Object pnl -Minimum).Minimum
 contractDistribution=$sizes
 daily=$dayRows
}
$jsonText = $dailyReport | ConvertTo-Json -Depth 5
[IO.File]::WriteAllText((Join-Path (Get-Location) $OutputJson),$jsonText)
$dailyReport | Select-Object -ExcludeProperty daily | ConvertTo-Json -Depth 4
