param(
    [int]$PollIntervalSeconds = 10
)

$ErrorActionPreference = "Continue"
$RepoRoot = Split-Path -Parent $PSScriptRoot
Set-Location $RepoRoot

$branch = "main"
$envFile = Join-Path $RepoRoot ".env.local"
if (Test-Path $envFile) {
    Get-Content $envFile | ForEach-Object {
        $line = $_.Trim()
        if ($line -match "^SYNC_BRANCH=(.+)$") { $branch = $Matches[1].Trim() }
        if ($line -match "^POLL_INTERVAL_SECONDS=(\d+)$") { $PollIntervalSeconds = [int]$Matches[1] }
    }
}

Write-Host "==> Windows Cloud-to-Fire-TV Auto-Sync started" -ForegroundColor Cyan
Write-Host "    Repo:     $RepoRoot (origin/$branch)"
Write-Host "    Interval: ${PollIntervalSeconds}s (Press Ctrl+C to stop)"
Write-Host ""

# Initial deploy on startup
& (Join-Path $PSScriptRoot "deploy-tv.ps1")
if ($LASTEXITCODE -ne 0) {
    Write-Host "WARN: Initial deploy failed; will retry on next push." -ForegroundColor Yellow
}

$lastSha = (git rev-parse HEAD).Trim()

while ($true) {
    Start-Sleep -Seconds $PollIntervalSeconds
    git fetch -q origin $branch
    if ($LASTEXITCODE -ne 0) {
        Write-Host "[$(Get-Date -Format 'HH:mm:ss')] WARN: git fetch failed, retrying..." -ForegroundColor Yellow
        continue
    }

    $remoteSha = (git rev-parse "origin/$branch").Trim()
    if ($remoteSha -ne $lastSha) {
        Write-Host ""
        Write-Host "[$(Get-Date -Format 'HH:mm:ss')] New build detected on origin/$branch ($($remoteSha.Substring(0,7)))" -ForegroundColor Cyan
        & (Join-Path $PSScriptRoot "deploy-tv.ps1")
        if ($LASTEXITCODE -eq 0) {
            $lastSha = (git rev-parse HEAD).Trim()
            Write-Host "[$(Get-Date -Format 'HH:mm:ss')] Watching for next cloud push..." -ForegroundColor Green
        } else {
            Write-Host "[$(Get-Date -Format 'HH:mm:ss')] WARN: Deploy failed; will retry on next cycle." -ForegroundColor Yellow
        }
    }
}
