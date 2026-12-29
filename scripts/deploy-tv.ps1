param(
    [string]$FireTvIp = "",
    [string]$VpkgPath = "",
    [string]$AppId = "",
    [switch]$NoPull
)

$ErrorActionPreference = "Stop"
$RepoRoot = Split-Path -Parent $PSScriptRoot
Set-Location $RepoRoot

# Load .env.local if present
$envVars = @{
    FIRE_TV_IP   = "192.168.1.63"
    FIRE_TV_PORT = "5555"
    APP_ID       = "com.esy.tv.main"
    VPKG_PATH    = "dist/esy-tv_armv7.vpkg"
    SYNC_BRANCH  = "main"
}

$envFile = Join-Path $RepoRoot ".env.local"
if (Test-Path $envFile) {
    Get-Content $envFile | ForEach-Object {
        $line = $_.Trim()
        if ($line -and -not $line.StartsWith("#") -and $line.Contains("=")) {
            $parts = $line.Split("=", 2)
            $envVars[$parts[0].Trim()] = $parts[1].Trim()
        }
    }
}

if ($FireTvIp) { $envVars["FIRE_TV_IP"] = $FireTvIp }
if ($VpkgPath) { $envVars["VPKG_PATH"] = $VpkgPath }
if ($AppId)    { $envVars["APP_ID"] = $AppId }

$ip = $envVars["FIRE_TV_IP"]
$port = $envVars["FIRE_TV_PORT"]
$appId = $envVars["APP_ID"]
$vpkg = $envVars["VPKG_PATH"]
$branch = $envVars["SYNC_BRANCH"]
$target = "${ip}:${port}"

# Locate adb.exe
$adb = (Get-Command adb -ErrorAction SilentlyContinue).Source
if (-not $adb) {
    $candidates = @(
        "$env:LOCALAPPDATA\platform-tools\adb.exe",
        "$env:LOCALAPPDATA\Microsoft\WinGet\Links\adb.exe",
        "$env:LOCALAPPDATA\Android\Sdk\platform-tools\adb.exe",
        "C:\platform-tools\adb.exe"
    )
    foreach ($c in $candidates) {
        if (Test-Path $c) { $adb = $c; break }
    }
}
if (-not $adb) {
    Write-Host "ERROR: adb.exe not found. Run .\scripts\setup-windows.ps1 first." -ForegroundColor Red
    exit 1
}

if (-not $NoPull) {
    Write-Host "==> Syncing latest cloud build from GitHub (origin/$branch)..." -ForegroundColor Cyan
    git pull --ff-only origin $branch
    if ($LASTEXITCODE -ne 0) {
        Write-Host "ERROR: git pull failed." -ForegroundColor Red
        exit 1
    }
}

$fullVpkg = Join-Path $RepoRoot $vpkg
if (-not (Test-Path $fullVpkg)) {
    Write-Host "ERROR: Package not found at $fullVpkg" -ForegroundColor Red
    exit 1
}

Write-Host "==> Connecting to Fire TV at $target..." -ForegroundColor Cyan
& $adb connect $target

$devicesOut = & $adb devices
Write-Host ($devicesOut -join "`n")

$deviceId = $null
foreach ($line in $devicesOut) {
    if ($line -match "^(\S+)\s+device$") {
        if ($Matches[1].StartsWith($ip)) {
            $deviceId = $Matches[1]
            break
        }
        if (-not $deviceId) {
            $deviceId = $Matches[1]
        }
    }
}

if (-not $deviceId) {
    Write-Host ""
    Write-Host "ERROR: Fire TV not online/authorized yet." -ForegroundColor Red
    Write-Host "Checklist:" -ForegroundColor Yellow
    Write-Host "  1. Check your TV screen and click 'Allow' on any debugging authorization popup!"
    Write-Host "  2. Confirm Windows PC and Fire TV are on the same Wi-Fi network."
    Write-Host "  3. On Fire TV, verify Settings -> My Fire TV -> Developer Options -> TCP/IP Debugging is ON."
    Write-Host "  4. Confirm Fire TV IP is $ip (or run .\scripts\deploy-tv.ps1 -FireTvIp 192.168.1.XX)."
    exit 1
}

$vpkgName = Split-Path -Leaf $fullVpkg
$remotePath = "/tmp/$vpkgName"

$pkgName = $appId -replace "\.main$", ""
Write-Host "==> Stopping any running instance of $pkgName on Fire TV..." -ForegroundColor Cyan
& $adb -s $deviceId shell "vlcm terminate-app -f -p $pkgName" 2>$null | Out-Null

Write-Host "==> Pushing $vpkgName to Fire TV ($deviceId)..." -ForegroundColor Cyan
& $adb -s $deviceId push $fullVpkg $remotePath
if ($LASTEXITCODE -ne 0) { exit 1 }

Write-Host "==> Installing package with vpm install..." -ForegroundColor Cyan
& $adb -s $deviceId shell "vpm install $remotePath --force"
if ($LASTEXITCODE -ne 0) {
    Write-Host "    Retrying without --force..." -ForegroundColor Yellow
    & $adb -s $deviceId shell "vpm install $remotePath"
    if ($LASTEXITCODE -ne 0) { exit 1 }
}

Write-Host "==> Launching $appId on Fire TV..." -ForegroundColor Cyan
& $adb -s $deviceId shell "vlcm launch-app pkg://$appId"
if ($LASTEXITCODE -ne 0) {
    Write-Host "    Trying vmsgr send..." -ForegroundColor Yellow
    & $adb -s $deviceId shell "vmsgr send pkg://$appId"
}

Write-Host "==> Deployed and launched on Fire TV ($deviceId)!" -ForegroundColor Green
