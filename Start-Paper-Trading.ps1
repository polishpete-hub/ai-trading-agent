$ErrorActionPreference = 'Stop'
$strategyRoot = $PSScriptRoot
$scope = Get-Content -Raw -LiteralPath (Join-Path $strategyRoot 'config/trading-scope.json') | ConvertFrom-Json
if ($scope.allowedFuturesRoots) {
    & (Join-Path $strategyRoot 'Start-Futures-Lab.ps1')
    return
}
$nodePath = (Get-Command node).Source
$env:NODE_USE_SYSTEM_CA = '1'
$logDirectory = Join-Path $strategyRoot 'runs'
New-Item -ItemType Directory -Path $logDirectory -Force | Out-Null
$workerLock = Join-Path $logDirectory 'paper-worker.lock'
$workerRunning = $false
if (Test-Path -LiteralPath $workerLock) {
    $workerInfo = Get-Content -Raw -LiteralPath $workerLock | ConvertFrom-Json
    $workerProcess = Get-CimInstance Win32_Process -Filter "ProcessId = $($workerInfo.pid)"
    if ($workerProcess -and $workerProcess.CommandLine -like '*paper-worker.mjs*') { $workerRunning = $true }
    elseif ($workerProcess) { throw 'Lock PID belongs to another process; inspect the worker lock before starting.' }
}
if (-not $workerRunning) {
    Start-Process -FilePath $nodePath -ArgumentList 'src/paper-worker.mjs' -WorkingDirectory $strategyRoot -WindowStyle Hidden -RedirectStandardOutput (Join-Path $logDirectory 'paper-worker.stdout.log') -RedirectStandardError (Join-Path $logDirectory 'paper-worker.stderr.log')
    Write-Output 'Starting real-data paper trading. Runs while this computer stays awake.'
} else { Write-Output 'Real-data paper worker is already running.' }
& (Join-Path $strategyRoot 'Start-Lab.ps1')
