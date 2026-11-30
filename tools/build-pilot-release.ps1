param([switch]$SkipTests)
$ErrorActionPreference='Stop'
$root=Split-Path -Parent $PSScriptRoot
$config=Get-Content -LiteralPath (Join-Path $root 'release/version.json') -Raw | ConvertFrom-Json
$toolRoot='C:\Users\konta\Documents\Codex\2026-08-18\wa\work\android-tools'
$buildTools=Join-Path $toolRoot 'sdk/build-tools/35.0.0'
$androidJar=Join-Path $toolRoot 'sdk/platforms/android-35/android.jar'
$javaHome=Join-Path $toolRoot 'jdk/unpacked/jdk-17.0.20+8'
$javac=Join-Path $javaHome 'bin/javac.exe'
$d8=Join-Path $buildTools 'd8.bat'
$aapt=Join-Path $buildTools 'aapt.exe'
$zipalign=Join-Path $buildTools 'zipalign.exe'
$build=Join-Path $root ("apk_build_{0}_pilot_release" -f $config.versionCode)
$stage=Join-Path $build 'stage'
$classes=Join-Path $build 'classes'
$dex=Join-Path $build 'dex'
$unaligned=Join-Path $build ("SehVia-{0}-UNALIGNED.apk" -f $config.versionName)
$aligned=Join-Path $build ("SehVia-{0}-ALIGNED.apk" -f $config.versionName)
$final=Join-Path $build ("SehVia-Android-Update-{0}-Pilot-FINAL.apk" -f $config.versionName)
foreach($required in @($javac,$d8,$aapt,$zipalign,$androidJar)){if(-not(Test-Path -LiteralPath $required)){throw "Buildwerkzeug fehlt: $required"}}
& (Join-Path $root 'tools/sync-release-version.ps1')
& (Join-Path $root 'tools/verify-release-state.ps1')
if(-not $SkipTests){& (Join-Path $root 'tools/run-pilot-regression.ps1') -IncludeAll}
if(Test-Path -LiteralPath (Join-Path $root 'browser_test_merge_31042/papierkram-import-data.js')){throw 'Eingebettete Papierkram-Kundendaten dürfen nicht ausgeliefert werden.'}
if(Test-Path -LiteralPath $build){throw "Buildziel existiert bereits: $build"}
& node (Join-Path $root 'tools/build-web-assets.js')
if($LASTEXITCODE -ne 0){throw 'Web-Asset-Build fehlgeschlagen.'}
$web=Join-Path $root ("release/web-assets-{0}/standard" -f $config.versionCode)
New-Item -ItemType Directory -Path $stage,$classes,$dex,(Join-Path $stage 'assets/www') | Out-Null
$env:JAVA_HOME=$javaHome
$env:Path=(Join-Path $javaHome 'bin')+';'+$env:Path
$localAndroidJar=Join-Path $build 'android.jar'
Copy-Item -LiteralPath $androidJar -Destination $localAndroidJar
Copy-Item -Path (Join-Path $web '*') -Destination (Join-Path $stage 'assets/www') -Recurse -Force
if(Test-Path -LiteralPath (Join-Path $stage 'assets/www/papierkram-import-data.js')){throw 'Eingebettete Papierkram-Kundendaten im APK-Staging gefunden.'}
$sources=Get-ChildItem (Join-Path $root 'native_pdf_fix/src') -Recurse -Filter '*.java' | ForEach-Object FullName
& $javac -source 8 -target 8 -encoding UTF-8 -cp $localAndroidJar -d $classes $sources
if($LASTEXITCODE -ne 0){throw 'Java-Kompilierung fehlgeschlagen.'}
$classFiles=Get-ChildItem $classes -Recurse -Filter '*.class' | ForEach-Object FullName
& $d8 --min-api 23 --lib $localAndroidJar --output $dex $classFiles
if($LASTEXITCODE -ne 0){throw 'DEX-Erzeugung fehlgeschlagen.'}
& $aapt package -f -M (Join-Path $root 'native_pdf_fix/AndroidManifest.xml') -S (Join-Path $root 'native_pdf_fix/res') -A (Join-Path $stage 'assets') -I $localAndroidJar -F $unaligned
if($LASTEXITCODE -ne 0){throw 'APK-Paketierung fehlgeschlagen.'}
Push-Location $dex
try{& $aapt add $unaligned 'classes.dex'}finally{Pop-Location}
if($LASTEXITCODE -ne 0){throw 'classes.dex konnte nicht hinzugefügt werden.'}
& $zipalign -f -p 4 $unaligned $aligned
if($LASTEXITCODE -ne 0){throw 'ZIP-Ausrichtung fehlgeschlagen.'}
& (Join-Path $root 'sign_apk.ps1') -InputApk $aligned -OutputApk $final
if($LASTEXITCODE -ne 0){throw 'APK-Signatur fehlgeschlagen.'}
$alignment=& $zipalign -c -v 4 $final 2>&1
if($LASTEXITCODE -ne 0){throw 'Fertige APK ist nicht korrekt ausgerichtet.'}
$signature=& (Join-Path $root 'verify_signed_apk.ps1') -ApkPath $final 2>&1
if($LASTEXITCODE -ne 0){throw 'Signaturprüfung fehlgeschlagen.'}
$badging=& $aapt dump badging $final 2>&1
if($LASTEXITCODE -ne 0){throw 'APK-Metadaten konnten nicht gelesen werden.'}
$packageLine=$badging|Where-Object{$_ -like 'package:*'}|Select-Object -First 1
if($packageLine -notmatch "name='$($config.packageId)'" -or $packageLine -notmatch "versionCode='$($config.versionCode)'" -or $packageLine -notmatch "versionName='$($config.versionName)'"){throw "APK-Metadaten weichen ab: $packageLine"}
Add-Type -AssemblyName System.IO.Compression.FileSystem
$archive=[IO.Compression.ZipFile]::OpenRead($final)
try{$duplicates=$archive.Entries|Group-Object FullName|Where-Object Count -gt 1;if($duplicates){throw ('Doppelte APK-Einträge: '+(($duplicates.Name)-join ', '))}}finally{$archive.Dispose()}
$temp=Join-Path $env:TEMP ("sehvia-release-verify-{0}" -f $config.versionCode)
if(Test-Path -LiteralPath $temp){Remove-Item -LiteralPath $temp -Recurse -Force}
New-Item -ItemType Directory -Path $temp|Out-Null
Copy-Item -LiteralPath $final -Destination (Join-Path $temp 'release.zip')
Expand-Archive -LiteralPath (Join-Path $temp 'release.zip') -DestinationPath (Join-Path $temp 'apk')
$assetMismatches=@()
Get-ChildItem $web -File|ForEach-Object{$packed=Join-Path $temp ('apk/assets/www/'+$_.Name);if(-not(Test-Path -LiteralPath $packed) -or (Get-FileHash $_.FullName).Hash -ne (Get-FileHash $packed).Hash){$assetMismatches+=$_.Name}}
if($assetMismatches){throw ('Assetabweichungen: '+($assetMismatches-join ', '))}
$hash=(Get-FileHash -LiteralPath $final -Algorithm SHA256).Hash
$git='C:\Users\konta\.cache\codex-runtimes\codex-primary-runtime\dependencies\native\git\cmd\git.exe'
$commit=(& $git -C $root rev-parse HEAD).Trim()
$report=[ordered]@{versionName=$config.versionName;versionCode=$config.versionCode;packageId=$config.packageId;commit=$commit;apk=$final;sizeBytes=(Get-Item $final).Length;sha256=$hash;zipAligned=$true;duplicateEntries=0;assetsEqual=$true;signatureOutput=($signature-join "`n");packageMetadata=$packageLine;builtAt=(Get-Date).ToString('o')}
$report|ConvertTo-Json -Depth 5|Set-Content -LiteralPath (Join-Path $build 'release-report.json') -Encoding utf8
Write-Output $final
Write-Output ("SHA-256: $hash")
Write-Output $packageLine
