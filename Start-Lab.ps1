$ErrorActionPreference = 'Stop'
$strategyRoot = $PSScriptRoot
try {
    $response = Invoke-RestMethod -Uri 'http://127.0.0.1:8765/api/futures' -TimeoutSec 2
    if (-not $response.agents) { throw 'Port 8765 is occupied by a different application.' }
    Write-Output 'Strategy Lab is already available at http://127.0.0.1:8765'
} catch {
    if ($_.Exception.Message -like '*different application*') { throw }
    $nodePath = (Get-Command node).Source
    $logDirectory = Join-Path $strategyRoot 'runs'
    New-Item -ItemType Directory -Path $logDirectory -Force | Out-Null
    Start-Process -FilePath $nodePath -ArgumentList 'src/cli.mjs', 'serve' -WorkingDirectory $strategyRoot -WindowStyle Hidden -RedirectStandardOutput (Join-Path $logDirectory 'dashboard.stdout.log') -RedirectStandardError (Join-Path $logDirectory 'dashboard.stderr.log')
    $deskReady = $false
    for ($deskAttempt = 0; $deskAttempt -lt 10; $deskAttempt++) {
        try {
            $deskResponse = Invoke-RestMethod -Uri 'http://127.0.0.1:8765/api/morning' -TimeoutSec 2
            if ($deskResponse.settings) { $deskReady = $true; break }
        } catch { Start-Sleep -Milliseconds 500 }
    }
    if (-not $deskReady) { throw 'Dashboard did not become ready. Inspect runs/dashboard.stderr.log.' }
    Write-Output 'Morning Desk ready at http://127.0.0.1:8765. Independent local paper accounts at /lab.'
}
