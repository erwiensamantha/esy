param(
    [string]$FireTvIp = "",
    [switch]$NoPull
)

$ErrorActionPreference = "Stop"
$argsList = @{
    VpkgPath = "dist/esy-tv_armv7.vpkg"
    AppId    = "com.esy.tv.main"
}
if ($FireTvIp) { $argsList["FireTvIp"] = $FireTvIp }
if ($NoPull)   { $argsList["NoPull"]   = $true }

& (Join-Path $PSScriptRoot "deploy-tv.ps1") @argsList
