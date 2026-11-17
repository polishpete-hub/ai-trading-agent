$ErrorActionPreference = 'Stop'
$strategyRoot = $PSScriptRoot
$env:NODE_USE_SYSTEM_CA = '1'
$config = Get-Content -Raw -LiteralPath (Join-Path $strategyRoot 'config/futures-lab.json') | ConvertFrom-Json
$runDirectory = Join-Path $strategyRoot $config.runDirectory
New-Item -ItemType Directory -Path $runDirectory -Force | Out-Null
$lockPath = Join-Path $runDirectory 'worker.lock'
$running = $false
if (Test-Path -LiteralPath $lockPath) {
    $record = Get-Content -Raw -LiteralPath $lockPath | ConvertFrom-Json
    $worker = Get-CimInstance Win32_Process -Filter "ProcessId = $($record.pid)"
    if ($worker -and $worker.CommandLine -like '*futures-worker.mjs*') { $running = $true }
    elseif ($worker) { throw 'Futures lock PID belongs to a different process.' }
}
if (-not $running) {
    Start-Process -FilePath (Get-Command node).Source -ArgumentList 'src/futures-worker.mjs' -WorkingDirectory $strategyRoot -WindowStyle Hidden -RedirectStandardOutput (Join-Path $runDirectory 'stdout.log') -RedirectStandardError (Join-Path $runDirectory 'stderr.log')
    Write-Output 'Started NQ/MNQ delayed-data paper experiments. Runs while this computer is awake.'
} else { Write-Output 'Futures worker is already running.' }
& (Join-Path $strategyRoot 'Start-Lab.ps1')
