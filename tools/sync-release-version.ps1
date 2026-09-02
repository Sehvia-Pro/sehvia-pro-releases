param([string]$VersionFile = "release/version.json")
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$config = Get-Content -LiteralPath (Join-Path $root $VersionFile) -Raw | ConvertFrom-Json
if ($config.packageId -ne 'de.sehvia.optik') { throw 'Die Paket-ID darf nicht geändert werden.' }
if ($config.versionCode -lt 31400) { throw 'Der versionCode muss mindestens 31400 sein.' }
$app = Join-Path $root 'native_pdf_fix/src/de/sehvia/optik/MainActivity.java'
$manifest = Join-Path $root 'native_pdf_fix/AndroidManifest.xml'
$worker = Join-Path $root 'browser_test_merge_31042/service-worker.js'
$index = Join-Path $root 'browser_test_merge_31042/index.html'
$appText = Get-Content -LiteralPath $app -Raw
$appText = $appText -replace 'SehViaAndroid/[0-9.]+', ('SehViaAndroid/' + $config.versionName)
$appText = $appText -replace 'index\.html\?appVersion=[0-9.]+', ('index.html?appVersion=' + $config.versionName)
Set-Content -LiteralPath $app -Value $appText -NoNewline -Encoding utf8
$manifestText = Get-Content -LiteralPath $manifest -Raw
$manifestText = $manifestText -replace 'android:versionCode="\d+"', ('android:versionCode="' + $config.versionCode + '"')
$manifestText = $manifestText -replace 'android:versionName="[^"]+"', ('android:versionName="' + $config.versionName + '"')
Set-Content -LiteralPath $manifest -Value $manifestText -NoNewline -Encoding utf8
$workerText = Get-Content -LiteralPath $worker -Raw
$workerText = $workerText -replace "const CACHE_NAME = '[^']+';", ("const CACHE_NAME = '" + $config.cacheName + "';")
$workerText = $workerText -replace 'v=\d+\.\d+', ('v=' + $config.assetVersion)
Set-Content -LiteralPath $worker -Value $workerText -NoNewline -Encoding utf8
$indexText = Get-Content -LiteralPath $index -Raw
$indexText = $indexText -replace 'v=\d+\.\d+', ('v=' + $config.assetVersion)
$indexText = $indexText -replace "window\.SEHVIA_CORE_RUNTIME_DISABLED='statistics-cockpit-[0-9.]+';", ("window.SEHVIA_CORE_RUNTIME_DISABLED='statistics-cockpit-" + $config.versionName + "';")
Set-Content -LiteralPath $index -Value $indexText -NoNewline -Encoding utf8
Write-Output ("Version synchronisiert: {0} ({1}), Assets {2}" -f $config.versionName,$config.versionCode,$config.assetVersion)
