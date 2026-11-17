$ErrorActionPreference = 'Stop'
$strategyRoot = $PSScriptRoot
$config = Get-Content -Raw -LiteralPath (Join-Path $strategyRoot 'config/futures-lab.json') | ConvertFrom-Json
$runDirectory = Join-Path $strategyRoot $config.runDirectory
New-Item -ItemType Directory -Path $runDirectory -Force | Out-Null
@{ requestedAt = [DateTime]::UtcNow.ToString('o'); reason = 'Local graceful stop' } | ConvertTo-Json | Set-Content -LiteralPath (Join-Path $runDirectory 'stop.json') -Encoding Ascii
Write-Output 'Stop requested. The worker exits after its current cycle and preserves virtual positions. Use Pause entries in the dashboard to keep protective exit monitoring active instead.'
