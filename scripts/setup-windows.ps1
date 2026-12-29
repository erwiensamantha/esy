param(
    [string]$FireTvIp = "192.168.1.63"
)

$ErrorActionPreference = "Stop"
$RepoRoot = Split-Path -Parent $PSScriptRoot
$ToolsDir = Join-Path $env:LOCALAPPDATA "platform-tools"
$LocalAdb = Join-Path $ToolsDir "adb.exe"

Write-Host "==> Checking Git..." -ForegroundColor Cyan
if (-not (Get-Command git -ErrorAction SilentlyContinue)) {
    Write-Host "ERROR: Git is not installed. Install it from https://git-scm.com/download/win" -ForegroundColor Red
    exit 1
}

Write-Host "==> Checking Android Platform-Tools (adb.exe)..." -ForegroundColor Cyan
$adbPath = $null
$adbCmd = Get-Command adb -ErrorAction SilentlyContinue
if ($adbCmd) {
    $adbPath = $adbCmd.Source
} else {
    $fallbackPaths = @(
        $LocalAdb,
        "$env:LOCALAPPDATA\Microsoft\WinGet\Links\adb.exe",
        "$env:LOCALAPPDATA\Android\Sdk\platform-tools\adb.exe",
        "C:\platform-tools\adb.exe"
    )
    foreach ($p in $fallbackPaths) {
        if (Test-Path $p) {
            $adbPath = $p
            break
        }
    }
}

if (-not $adbPath) {
    Write-Host "    Downloading official Google Android Platform-Tools (no winget needed)..." -ForegroundColor Yellow
    $zipPath = Join-Path $env:TEMP "platform-tools-latest-windows.zip"
    Invoke-WebRequest -Uri "https://dl.google.com/android/repository/platform-tools-latest-windows.zip" -OutFile $zipPath -UseBasicParsing
    Expand-Archive -Path $zipPath -DestinationPath $env:LOCALAPPDATA -Force
    Remove-Item $zipPath -Force -ErrorAction SilentlyContinue

    if (-not (Test-Path $LocalAdb)) {
        Write-Host "ERROR: Failed to extract adb.exe to $LocalAdb" -ForegroundColor Red
        exit 1
    }
    $adbPath = $LocalAdb

    # Add to User PATH permanently if not already present
    $userPath = [System.Environment]::GetEnvironmentVariable("Path", "User")
    if (-not $userPath) { $userPath = "" }
    if ($userPath -notlike "*$ToolsDir*") {
        $newUserPath = if ($userPath) { "$userPath;$ToolsDir" } else { $ToolsDir }
        [System.Environment]::SetEnvironmentVariable("Path", $newUserPath, "User")
    }
    $env:Path = "$ToolsDir;$env:Path"
    Write-Host "    Installed adb.exe to $adbPath" -ForegroundColor Green
}

& $adbPath version | Select-Object -First 2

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
Write-Host "  2. Deploy once right now:        powershell -ExecutionPolicy Bypass -File .\scripts\deploy-tv.ps1"
Write-Host "  3. Or run cloud auto-sync mode:  powershell -ExecutionPolicy Bypass -File .\scripts\watch-and-deploy.ps1"
