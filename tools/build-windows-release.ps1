param([switch]$SkipTests)
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$config = Get-Content -LiteralPath (Join-Path $root 'release/version.json') -Raw | ConvertFrom-Json
$build = Join-Path $root ("windows_build_{0}" -f $config.versionCode)
$stage = Join-Path $build 'portable/SehVia'
$app = Join-Path $stage 'app'
$delivery = Join-Path $build 'delivery'
$csc = 'C:\Windows\Microsoft.NET\Framework64\v4.0.30319\csc.exe'
if (-not (Test-Path -LiteralPath $csc)) { throw "C#-Compiler fehlt: $csc" }
if (Test-Path -LiteralPath $build) { throw "Buildziel existiert bereits: $build" }

& (Join-Path $root 'tools/sync-release-version.ps1')
& (Join-Path $root 'tools/verify-release-state.ps1')
if (-not $SkipTests) { & (Join-Path $root 'tools/run-pilot-regression.ps1') -IncludeAll }
if (Test-Path -LiteralPath (Join-Path $root 'browser_test_merge_31042/papierkram-import-data.js')) { throw 'Eingebettete Papierkram-Kundendaten dürfen nicht ausgeliefert werden.' }

New-Item -ItemType Directory -Path $app,$delivery | Out-Null
Copy-Item -Path (Join-Path $root 'browser_test_merge_31042/*') -Destination $app -Recurse -Force
Copy-Item -LiteralPath (Join-Path $root 'release/version.json') -Destination (Join-Path $stage 'version.json')

$launcher = Join-Path $stage 'SehVia.exe'
& $csc /nologo /target:winexe /optimize+ "/out:$launcher" /reference:System.Windows.Forms.dll (Join-Path $root 'windows/SehViaLauncher.cs')
if ($LASTEXITCODE -ne 0) { throw 'Windows-Starter konnte nicht kompiliert werden.' }

$portable = Join-Path $delivery ("SehVia-Windows-Portable-{0}.zip" -f $config.versionName)
Compress-Archive -LiteralPath $stage -DestinationPath $portable -CompressionLevel Optimal
$installerSource = Join-Path $build 'SehViaInstaller.cs'
(Get-Content -Raw -LiteralPath (Join-Path $root 'windows/SehViaInstaller.cs')).Replace('__SEHVIA_VERSION__',$config.versionName) | Set-Content -LiteralPath $installerSource -Encoding utf8
$payload = Join-Path $build 'payload.zip'
Compress-Archive -Path (Join-Path $stage '*') -DestinationPath $payload -CompressionLevel Optimal
$installer = Join-Path $delivery ("SehVia-Windows-Setup-{0}.exe" -f $config.versionName)
& $csc /nologo /target:winexe /optimize+ "/out:$installer" /reference:System.Windows.Forms.dll /reference:Microsoft.CSharp.dll /reference:System.IO.Compression.dll /reference:System.IO.Compression.FileSystem.dll "/resource:$payload,SehViaPayload" $installerSource
if ($LASTEXITCODE -ne 0) { throw 'Windows-Installationsprogramm konnte nicht kompiliert werden.' }

$isolated = Join-Path $env:TEMP ("SehVia-Isolated-{0}" -f $config.versionCode)
if (Test-Path -LiteralPath $isolated) { Remove-Item -LiteralPath $isolated -Recurse -Force }
$installTest = Start-Process -FilePath $installer -ArgumentList ('--test-install=' + $isolated) -Wait -PassThru -WindowStyle Hidden
if ($installTest.ExitCode -ne 0 -or -not (Test-Path (Join-Path $isolated 'SehVia.exe'))) { throw 'Isolierter Windows-Installationstest fehlgeschlagen.' }
$startTest = Start-Process -FilePath (Join-Path $isolated 'SehVia.exe') -ArgumentList '--self-test' -PassThru -WindowStyle Hidden
if (-not $startTest.WaitForExit(15000)) { $startTest.Kill(); throw 'Windows-Erststarttest überschritt 15 Sekunden.' }
if ($startTest.ExitCode -ne 0) { throw 'Windows-Erststarttest fehlgeschlagen.' }
Remove-Item -LiteralPath $isolated -Recurse -Force

$sourceFiles = Get-ChildItem (Join-Path $root 'browser_test_merge_31042') -File | Sort-Object Name
$stageFiles = Get-ChildItem $app -File | Sort-Object Name
if ($sourceFiles.Count -ne $stageFiles.Count) { throw 'Windows-Assetanzahl weicht vom Quellstand ab.' }
foreach ($source in $sourceFiles) {
    $packed = Join-Path $app $source.Name
    if ((Get-FileHash $source.FullName -Algorithm SHA256).Hash -ne (Get-FileHash $packed -Algorithm SHA256).Hash) { throw "Windows-Assetabweichung: $($source.Name)" }
}

$privatePatterns = 'BEGIN [A-Z ]*PRIVATE KEY|client_secret\s*[:=]\s*["''][^"'']+|access_token\s*[:=]\s*["''][^"'']+|refresh_token\s*[:=]\s*["''][^"'']+'
$hits = Get-ChildItem $stage -File -Recurse | Where-Object Extension -in '.html','.js','.json','.txt','.md' | Select-String -Pattern $privatePatterns -CaseSensitive:$false
if ($hits) { throw ('Mögliche Geheimnisse im Windows-Paket: ' + (($hits.Path | Sort-Object -Unique) -join ', ')) }
if (Get-ChildItem $stage -File -Recurse | Where-Object Name -eq 'papierkram-import-data.js') { throw 'Eingebettete Papierkram-Kundendaten im Windows-Paket gefunden.' }

Copy-Item -LiteralPath (Join-Path $root 'windows/INSTALLATION.md') -Destination (Join-Path $delivery 'INSTALLATION.md')
Copy-Item -LiteralPath (Join-Path $root 'windows/DATENUMZUG.md') -Destination (Join-Path $delivery 'DATENUMZUG.md')
Copy-Item -LiteralPath (Join-Path $root 'windows/KNOWN_LIMITATIONS.md') -Destination (Join-Path $delivery 'KNOWN_LIMITATIONS.md')

$report = [ordered]@{
    versionName=$config.versionName; versionCode=$config.versionCode; packageType='Windows local web app';
    sourceCommit=(git -C $root rev-parse HEAD).Trim(); assetsEqual=$true; customerDataIncluded=$false; isolatedInstall=$true; isolatedFirstStart=$true;
    files=@(
        [ordered]@{path=$installer;sizeBytes=(Get-Item $installer).Length;sha256=(Get-FileHash $installer -Algorithm SHA256).Hash;signature='unsigned'},
        [ordered]@{path=$portable;sizeBytes=(Get-Item $portable).Length;sha256=(Get-FileHash $portable -Algorithm SHA256).Hash;signature='unsigned'}
    ); builtAt=(Get-Date).ToString('o')
}
$report | ConvertTo-Json -Depth 5 | Set-Content -LiteralPath (Join-Path $build 'windows-release-report.json') -Encoding utf8
$checksums = Get-ChildItem $delivery -File | ForEach-Object { "{0}  {1}" -f (Get-FileHash $_.FullName -Algorithm SHA256).Hash,$_.Name }
$checksums | Set-Content -LiteralPath (Join-Path $delivery 'SHA256SUMS.txt') -Encoding ascii
$report | ConvertTo-Json -Depth 5
