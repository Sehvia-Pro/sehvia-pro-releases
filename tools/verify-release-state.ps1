param([string]$VersionFile = 'release/version.json')
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$config = Get-Content -LiteralPath (Join-Path $root $VersionFile) -Raw | ConvertFrom-Json
$checks = @(
  @{ path='native_pdf_fix/src/de/sehvia/optik/MainActivity.java'; patterns=@("SehViaAndroid/$($config.versionName)","index.html?appVersion=$($config.versionName)") },
  @{ path='native_pdf_fix/AndroidManifest.xml'; patterns=@("android:versionCode=`"$($config.versionCode)`"","android:versionName=`"$($config.versionName)`"","package=`"$($config.packageId)`"") },
  @{ path='browser_test_merge_31042/service-worker.js'; patterns=@($config.cacheName,"v=$($config.assetVersion)") },
  @{ path='browser_test_merge_31042/index.html'; patterns=@("statistics-cockpit-$($config.versionName)") },
  @{ path='browser_test_merge_31042/sehvia-app.js'; patterns=@("SEHVIA_APP_VERSION={code:$($config.versionCode),name:'$($config.versionName)'}") }
)
foreach ($check in $checks) {
  $content = Get-Content -LiteralPath (Join-Path $root $check.path) -Raw
  foreach ($pattern in $check.patterns) { if (-not $content.Contains($pattern)) { throw "Versionsabweichung in $($check.path): $pattern" } }
}
if ((Get-Content -LiteralPath (Join-Path $root 'browser_test_merge_31042/service-worker.js') -Raw) -match 'v=312\.01|v311-|3\.12\.1') { throw 'Alter Versionsrest in ausführbaren Web-Assets.' }
Write-Output ("Releasezustand konsistent: {0} ({1})" -f $config.versionName,$config.versionCode)
