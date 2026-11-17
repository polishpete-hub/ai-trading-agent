$ErrorActionPreference = 'Stop'
$deskRoot = $PSScriptRoot
$env:NODE_USE_SYSTEM_CA = '1'
$deskRun = Join-Path $deskRoot 'runs/morning-desk'
New-Item -ItemType Directory -Path $deskRun -Force | Out-Null
$deskLock = Join-Path $deskRun 'worker.lock'
$deskRunning = $false
if (Test-Path -LiteralPath $deskLock) {
    $record = Get-Content -Raw -LiteralPath $deskLock | ConvertFrom-Json
    $worker = Get-CimInstance Win32_Process -Filter "ProcessId = $($record.pid)"
    if ($worker -and $worker.CommandLine -like '*src/desk-worker.mjs*') { $deskRunning = $true }
    elseif ($worker) { throw 'Morning Desk lock PID belongs to a different process.' }
}
if (-not $deskRunning) {
    Start-Process -FilePath (Get-Command node).Source -ArgumentList 'src/desk-worker.mjs' -WorkingDirectory $deskRoot -WindowStyle Hidden -RedirectStandardOutput (Join-Path $deskRun 'stdout.log') -RedirectStandardError (Join-Path $deskRun 'stderr.log')
    Write-Output 'Started Morning Desk collector and scheduled briefings. Computer must remain awake.'
} else { Write-Output 'Morning Desk collector is already running.' }
& (Join-Path $deskRoot 'Start-Futures-Lab.ps1')
