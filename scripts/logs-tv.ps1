param(
    [string]$FireTvIp = "",
    [int]$Lines = 200
)

$ErrorActionPreference = "Stop"
$RepoRoot = Split-Path -Parent $PSScriptRoot

$ip = "192.168.1.63"
$port = "5555"
$envFile = Join-Path $RepoRoot ".env.local"
if (Test-Path $envFile) {
    Get-Content $envFile | ForEach-Object {
        $line = $_.Trim()
        if ($line -and -not $line.StartsWith("#") -and $line.Contains("=")) {
            $parts = $line.Split("=", 2)
            if ($parts[0].Trim() -eq "FIRE_TV_IP") { $ip = $parts[1].Trim() }
            if ($parts[0].Trim() -eq "FIRE_TV_PORT") { $port = $parts[1].Trim() }
        }
    }
}
if ($FireTvIp) { $ip = $FireTvIp }
$target = "${ip}:${port}"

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

& $adb connect $target | Out-Null
Write-Host "==> Capturing last $Lines Fire TV Vega media/app log lines from $target..." -ForegroundColor Cyan
& $adb -s $target shell "loggingctl log -n $Lines" | Select-String -Pattern "esy|ESY|w3cmedia|MediaPlayer|MediaSource|SourceBuffer|Hls|Shaka|TrackBuffer|gstreamer|gst|ERROR|WARN"
