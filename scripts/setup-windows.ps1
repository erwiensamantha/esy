param(
    [string]$FireTvIp = "192.168.1.63"
)

$ErrorActionPreference = "Stop"
$RepoRoot = Split-Path -Parent $PSScriptRoot

Write-Host "==> Checking Git..." -ForegroundColor Cyan
if (-not (Get-Command git -ErrorAction SilentlyContinue)) {
    Write-Host "ERROR: Git is not installed. Install it via 'winget install Git.Git' or https://git-scm.com/download/win" -ForegroundColor Red
    exit 1
}

Write-Host "==> Checking Android Platform-Tools (adb.exe)..." -ForegroundColor Cyan
$adbCmd = Get-Command adb -ErrorAction SilentlyContinue
if (-not $adbCmd) {
    $fallbackPaths = @(
        "$env:LOCALAPPDATA\Microsoft\WinGet\Links\adb.exe",
        "$env:LOCALAPPDATA\Android\Sdk\platform-tools\adb.exe",
        "C:\platform-tools\adb.exe"
    )
    foreach ($p in $fallbackPaths) {
        if (Test-Path $p) {
            $adbCmd = Get-Command $p
            break
        }
    }
}

if (-not $adbCmd) {
    if (Get-Command winget -ErrorAction SilentlyContinue) {
        Write-Host "    Installing Google.PlatformTools via winget..." -ForegroundColor Yellow
        winget install --id Google.PlatformTools --exact --accept-source-agreements --accept-package-agreements
        Write-Host "    Installed! Refreshing PATH for this session..." -ForegroundColor Green
        $env:Path = [System.Environment]::GetEnvironmentVariable("Path", "Machine") + ";" + [System.Environment]::GetEnvironmentVariable("Path", "User")
    } else {
        Write-Host "    Downloading Google Platform-Tools zip to C:\platform-tools..." -ForegroundColor Yellow
        $zipPath = Join-Path $env:TEMP "platform-tools-latest-windows.zip"
        Invoke-WebRequest -Uri "https://dl.google.com/android/repository/platform-tools-latest-windows.zip" -OutFile $zipPath
        Expand-Archive -Path $zipPath -DestinationPath "C:\" -Force
        Remove-Item $zipPath -Force -ErrorAction SilentlyContinue
        $env:Path = "C:\platform-tools;" + $env:Path
    }
}

if (Get-Command adb -ErrorAction SilentlyContinue) {
    adb version | Select-Object -First 2
} else {
    Write-Host "NOTE: Restart PowerShell once so 'adb' is on your PATH, or run .\scripts\deploy-tv.ps1 directly." -ForegroundColor Yellow
}

$envFile = Join-Path $RepoRoot ".env.local"
if (-not (Test-Path $envFile)) {
    @"
# Local Fire TV deployment configuration (gitignored)
FIRE_TV_IP=$FireTvIp
FIRE_TV_PORT=5555
APP_ID=com.erwiensamantha.vegahelloworld.main
VPKG_PATH=dist/vegahelloworld_armv7.vpkg
SYNC_BRANCH=main
POLL_INTERVAL_SECONDS=10
"@ | Set-Content -Path $envFile -Encoding UTF8
    Write-Host "==> Created $envFile (FIRE_TV_IP=$FireTvIp)" -ForegroundColor Green
} else {
    Write-Host "==> Keeping existing $envFile" -ForegroundColor Green
}

Write-Host ""
Write-Host "Windows setup complete!" -ForegroundColor Green
Write-Host "  1. On your Fire TV, turn ON TCP/IP (Network) Debugging under Settings -> My Fire TV -> Developer Options."
Write-Host "  2. Deploy once right now:        .\scripts\deploy-tv.ps1"
Write-Host "  3. Or run cloud auto-sync mode:  .\scripts\watch-and-deploy.ps1"
