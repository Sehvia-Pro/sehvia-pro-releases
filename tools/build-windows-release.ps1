param([switch]$SkipTests)
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$config = Get-Content -LiteralPath (Join-Path $root 'release/version.json') -Raw | ConvertFrom-Json
$build = Join-Path $root ("windows_build_{0}" -f $config.versionCode)
$stage = Join-Path $build 'portable/SehVia'
$app = Join-Path $stage 'app'
$delivery = Join-Path $build 'delivery'
if (Test-Path -LiteralPath $build) { throw "Buildziel existiert bereits: $build" }

& (Join-Path $root 'tools/sync-release-version.ps1')
& (Join-Path $root 'tools/verify-release-state.ps1')
if (-not $SkipTests) { & (Join-Path $root 'tools/run-pilot-regression.ps1') -IncludeAll }
if (Test-Path -LiteralPath (Join-Path $root 'browser_test_merge_31042/papierkram-import-data.js')) { throw 'Eingebettete Papierkram-Kundendaten dürfen nicht ausgeliefert werden.' }

New-Item -ItemType Directory -Path $app,$delivery | Out-Null
& node (Join-Path $root 'tools/build-web-assets.js')
if ($LASTEXITCODE -ne 0) { throw 'Web-Asset-Build fehlgeschlagen.' }
$web = Join-Path $root ("release/web-assets-{0}/standard" -f $config.versionCode)
Copy-Item -Path (Join-Path $web '*') -Destination $app -Recurse -Force
Copy-Item -LiteralPath (Join-Path $root 'release/version.json') -Destination (Join-Path $app 'version.json')
$starterScript=Get-Content -LiteralPath (Join-Path $root 'windows/SehVia-Desktop-Starten.ps1') -Raw -Encoding UTF8
[IO.File]::WriteAllText((Join-Path $app 'SehVia-Desktop-Starten.ps1'),$starterScript,(New-Object Text.UTF8Encoding($true)))
Copy-Item -LiteralPath (Join-Path $root 'windows/app-icon.ico') -Destination (Join-Path $app 'app-icon.ico')
$starter=Join-Path $stage 'SehVia PRO starten.vbs'
$starterSource=Get-Content -LiteralPath (Join-Path $root 'windows/SehVia PRO starten.vbs') -Raw -Encoding UTF8
$ansi=[Text.Encoding]::GetEncoding(1252)
[IO.File]::WriteAllText($starter,$starterSource,$ansi)
if([IO.File]::ReadAllText($starter,$ansi) -cne $starterSource){throw 'Windows-1252-Kodierung des VBScript-Starters fehlgeschlagen.'}
$scriptCheck=& (Join-Path $env:WINDIR 'System32/cscript.exe') '//nologo' $starter '--self-test' 2>&1
if($LASTEXITCODE -ne 0 -or ($scriptCheck -join "`n") -notmatch 'SehVia-Starter bereit\.'){throw "VBScript-Starter im Windows-Staging fehlgeschlagen: $($scriptCheck -join ' ')"}

$portable = Join-Path $delivery ("SehVia-Windows-Portable-{0}.zip" -f $config.versionName)
Get-ChildItem -LiteralPath $stage -File -Recurse | Where-Object { $_.LastWriteTime.Year -lt 1980 } | ForEach-Object { $_.LastWriteTime = [datetime]'1980-01-02' }
Compress-Archive -LiteralPath $stage -DestinationPath $portable -CompressionLevel Optimal

$sourceFiles = Get-ChildItem $web -File | Sort-Object Name
$stageFiles = Get-ChildItem $app -File | Where-Object { $_.Name -in $sourceFiles.Name } | Sort-Object Name
if ($sourceFiles.Count -ne $stageFiles.Count) { throw 'Windows-Assetanzahl weicht vom Quellstand ab.' }
foreach ($source in $sourceFiles) {
    $packed = Join-Path $app $source.Name
    if ((Get-FileHash $source.FullName -Algorithm SHA256).Hash -ne (Get-FileHash $packed -Algorithm SHA256).Hash) { throw "Windows-Assetabweichung: $($source.Name)" }
}

$privatePatterns = 'BEGIN [A-Z ]*PRIVATE KEY|client_secret\s*[:=]\s*["''][^"'']+|access_token\s*[:=]\s*["''][^"'']+|refresh_token\s*[:=]\s*["''][^"'']+'
$hits = Get-ChildItem $stage -File -Recurse | Where-Object Extension -in '.html','.js','.json','.txt','.md' | Select-String -Pattern $privatePatterns -CaseSensitive:$false
if ($hits) { throw ('Mögliche Geheimnisse im Windows-Paket: ' + (($hits.Path | Sort-Object -Unique) -join ', ')) }
if (Get-ChildItem $stage -File -Recurse | Where-Object Name -eq 'papierkram-import-data.js') { throw 'Eingebettete Papierkram-Kundendaten im Windows-Paket gefunden.' }
if (Get-ChildItem $stage,$delivery -File -Recurse | Where-Object Extension -eq '.exe') { throw 'Ausführbare EXE im HTML-Windows-Paket gefunden.' }
if (Get-ChildItem $stage -File -Recurse | Where-Object Extension -eq '.map') { throw 'Source Map im Windows-Paket gefunden.' }
$rootFiles = @(Get-ChildItem $stage -File)
if ($rootFiles.Count -ne 1 -or $rootFiles[0].Name -ne 'SehVia PRO starten.vbs') { throw 'Unerwartete Datei im Windows-Hauptordner.' }

Copy-Item -LiteralPath (Join-Path $root 'windows/INSTALLATION.md') -Destination (Join-Path $delivery 'INSTALLATION.md')
Copy-Item -LiteralPath (Join-Path $root 'windows/DATENUMZUG.md') -Destination (Join-Path $delivery 'DATENUMZUG.md')
Copy-Item -LiteralPath (Join-Path $root 'windows/KNOWN_LIMITATIONS.md') -Destination (Join-Path $delivery 'KNOWN_LIMITATIONS.md')

$report = [ordered]@{
    versionName=$config.versionName; versionCode=$config.versionCode; packageType='Windows HTML portable';
    sourceCommit=(git -C $root rev-parse HEAD).Trim(); assetsEqual=$true; customerDataIncluded=$false; isolatedInstall=$false; isolatedFirstStart=$false;
    files=@(
        [ordered]@{path=$portable;sizeBytes=(Get-Item $portable).Length;sha256=(Get-FileHash $portable -Algorithm SHA256).Hash;signature='not applicable'}
    ); builtAt=(Get-Date).ToString('o')
}
$report | ConvertTo-Json -Depth 5 | Set-Content -LiteralPath (Join-Path $build 'windows-release-report.json') -Encoding utf8
$checksums = Get-ChildItem $delivery -File | ForEach-Object { "{0}  {1}" -f (Get-FileHash $_.FullName -Algorithm SHA256).Hash,$_.Name }
$checksums | Set-Content -LiteralPath (Join-Path $delivery 'SHA256SUMS.txt') -Encoding ascii
$report | ConvertTo-Json -Depth 5
