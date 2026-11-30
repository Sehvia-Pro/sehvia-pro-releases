param([switch]$SkipTests,[switch]$SkipBuild,[switch]$Repackage,[string]$ExistingHandbookPdf,[string]$ReleaseNotes='Aktuelle Verbesserungen und Fehlerbehebungen.',[string]$UpdateDownloadBaseUrl='https://github.com/Sehvia-Pro/sehvia-pro-releases/releases/latest/download/')
$ErrorActionPreference='Stop'
$root=Split-Path -Parent $PSScriptRoot
$config=Get-Content -LiteralPath (Join-Path $root 'release/version.json') -Raw | ConvertFrom-Json
$code=[int]$config.versionCode
$version=[string]$config.versionName
$apk=Join-Path $root ("apk_build_{0}_pilot_release/SehVia-Android-Update-{1}-Pilot-FINAL.apk" -f $code,$version)
$windows=Join-Path $root ("windows_build_{0}/portable/SehVia" -f $code)
$output=Join-Path $root 'release'
$stage=Join-Path $output '.staging'
$legacyStage=Join-Path $output ("package_{0}" -f $code)
$fullZip=Join-Path $output ("SehVia-PRO-Komplettpaket-v{0}.zip" -f $version)
$demoZip=Join-Path $output 'SehVia-PRO-Testversion-Demo.zip'
$downloadBase=[Uri]::new($UpdateDownloadBaseUrl)
if($downloadBase.Scheme -ne 'https' -or $downloadBase.UserInfo){throw 'Update-Download-Basis muss eine HTTPS-Adresse ohne Zugangsdaten sein.'}
$releasePrefix=[IO.Path]::GetFullPath($output).TrimEnd('\')+'\'
function Clear-ReleaseTarget([string]$target){
  $resolved=[IO.Path]::GetFullPath($target)
  if(-not $resolved.StartsWith($releasePrefix,[StringComparison]::OrdinalIgnoreCase)){throw "Löschziel liegt außerhalb des Release-Ordners: $resolved"}
  if(Test-Path -LiteralPath $target){
    $item=Get-Item -LiteralPath $target -Force
    if($item.Attributes -band [IO.FileAttributes]::ReparsePoint){throw "Verknüpftes Löschziel wird nicht entfernt: $resolved"}
    Remove-Item -LiteralPath $target -Recurse:$item.PSIsContainer -Force
  }
}
foreach($target in @($stage,$legacyStage,$fullZip,$demoZip)){Clear-ReleaseTarget $target}
if(-not $SkipBuild){
  & (Join-Path $root 'tools/build-pilot-release.ps1') -SkipTests:$SkipTests
  if($LASTEXITCODE -ne 0){throw 'Android-Build fehlgeschlagen.'}
  & (Join-Path $root 'tools/build-windows-release.ps1') -SkipTests:$SkipTests
  if($LASTEXITCODE -ne 0){throw 'Windows-Build fehlgeschlagen.'}
}
if(-not(Test-Path -LiteralPath $apk)){throw "Signierte APK fehlt: $apk"}
if(-not(Test-Path -LiteralPath (Join-Path $windows 'SehVia PRO starten.vbs'))){throw 'Windows-Desktop-Starter fehlt.'}
$manual=Join-Path $root 'Anleitung-SehVia.html'
$pdf=Join-Path $stage 'Anleitung/SehVia-Handbuch-und-Installation.pdf'
if($ExistingHandbookPdf -and -not(Test-Path -LiteralPath $ExistingHandbookPdf -PathType Leaf)){throw "Vorhandenes Handbuch-PDF fehlt: $ExistingHandbookPdf"}
$edge='C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe'
if(-not $ExistingHandbookPdf -and -not(Test-Path -LiteralPath $edge)){throw 'Microsoft Edge für die PDF-Erzeugung fehlt.'}
New-Item -ItemType Directory -Force -Path (Join-Path $stage 'full/Android'),(Join-Path $stage 'full/Desktop-Windows'),(Join-Path $stage 'full/Anleitung'),(Join-Path $stage 'demo'),(Join-Path $stage 'Anleitung') | Out-Null
$downloadPrefix=$downloadBase.AbsoluteUri.TrimEnd('/')
$updateManifest=[ordered]@{version=$version;releaseDate=(Get-Date).ToString('yyyy-MM-dd');releaseNotes=$ReleaseNotes;androidDownloadUrl=($downloadPrefix+'/SehVia-Android-Update-latest.apk');packageDownloadUrl=($downloadPrefix+'/SehVia-PRO-Komplettpaket-latest.zip')}
$manifestPath=Join-Path $stage 'version.json'
$updateManifest|ConvertTo-Json -Depth 3|Set-Content -LiteralPath $manifestPath -Encoding utf8
if($ExistingHandbookPdf){Copy-Item -LiteralPath $ExistingHandbookPdf -Destination $pdf -Force}
else{
  $edgeProfile=Join-Path $stage 'edge-pdf-profile'
  $manualUri=([System.Uri]::new($manual)).AbsoluteUri
  $arguments=@('--headless=new','--disable-gpu','--no-pdf-header-footer',("--user-data-dir=`"{0}`"" -f $edgeProfile),("--print-to-pdf=`"{0}`"" -f $pdf),$manualUri)
  $printed=Start-Process -FilePath $edge -ArgumentList $arguments -Wait -PassThru -WindowStyle Hidden
  if($printed.ExitCode -ne 0 -or -not(Test-Path -LiteralPath $pdf)){throw 'Handbuch-PDF konnte nicht erzeugt werden.'}
}
$full=Join-Path $stage 'full';$demo=Join-Path $stage 'demo';$desktop=Join-Path $full 'Desktop-Windows'
$sourceWindows=[IO.Path]::GetFullPath($windows).TrimEnd('\')+'\'
$targetDesktop=[IO.Path]::GetFullPath($desktop).TrimEnd('\')+'\'
$targetDemo=[IO.Path]::GetFullPath($demo).TrimEnd('\')+'\'
if($sourceWindows.StartsWith($targetDesktop,[StringComparison]::OrdinalIgnoreCase) -or $targetDesktop.StartsWith($sourceWindows,[StringComparison]::OrdinalIgnoreCase) -or $sourceWindows.StartsWith($targetDemo,[StringComparison]::OrdinalIgnoreCase) -or $targetDemo.StartsWith($sourceWindows,[StringComparison]::OrdinalIgnoreCase)){throw 'Windows-Quelle und Paket-Staging dürfen nicht ineinander liegen.'}
if(-not(Test-Path -LiteralPath (Join-Path $windows 'app/index.html'))){throw 'Windows-App-Quelle fehlt.'}
foreach($target in @($desktop,$demo)){
  Copy-Item -LiteralPath (Join-Path $windows 'SehVia PRO starten.vbs') -Destination (Join-Path $target 'SehVia PRO starten.vbs') -Force
  Copy-Item -LiteralPath (Join-Path $windows 'app') -Destination $target -Recurse -Force
  Copy-Item -LiteralPath $manifestPath -Destination (Join-Path $target 'app/version.json') -Force
  $scriptCheck=& (Join-Path $env:WINDIR 'System32/cscript.exe') '//nologo' (Join-Path $target 'SehVia PRO starten.vbs') '--self-test' 2>&1
  if($LASTEXITCODE -ne 0 -or ($scriptCheck -join "`n") -notmatch 'SehVia-Starter bereit\.'){throw "VBScript-Starter im Paket-Staging fehlgeschlagen: $($scriptCheck -join ' ')"}
}
Copy-Item -LiteralPath $apk -Destination (Join-Path $full ("Android/SehVia-Android-Update-{0}-Pilot-FINAL.apk" -f $version)) -Force
Copy-Item -LiteralPath $pdf -Destination (Join-Path $full 'Anleitung/SehVia-Handbuch-und-Installation.pdf') -Force
Copy-Item -LiteralPath (Join-Path $root 'LIESMICH-SCHNELLSTART.txt') -Destination (Join-Path $full 'Anleitung/LiesMich.txt') -Force
Copy-Item -LiteralPath (Join-Path $root 'SehVia-Demo-Kurzanleitung.txt') -Destination (Join-Path $demo 'LiesMich.txt') -Force
$privatePattern='BEGIN [A-Z ]*PRIVATE KEY|client_secret\s*[:=]\s*["''][^"'']+|access_token\s*[:=]\s*["''][^"'']+|refresh_token\s*[:=]\s*["''][^"'']+'
foreach($kind in @('full','demo')){
  $folder=Join-Path $stage $kind
  if(Get-ChildItem $folder -File -Recurse | Where-Object Extension -eq '.exe'){throw 'Ausführbare EXE im ZIP-Paket gefunden.'}
  if(Get-ChildItem $folder -File -Recurse | Where-Object {$_.Name -eq 'SehVia-Lizenz-Generator.html' -or $_.Extension -eq '.pem'}){throw 'Privater Lizenzgenerator oder Schlüssel im Paket.'}
  if(Get-ChildItem $folder -File -Recurse | Where-Object Extension -in '.html','.js','.json','.txt','.md' | Select-String -Pattern $privatePattern -CaseSensitive:$false){throw 'Mögliche Geheimnisse im Paket.'}
}
Add-Type -AssemblyName System.IO.Compression.FileSystem
function New-ReleaseZip([string]$source,[string]$destination){
  $archive=[IO.Compression.ZipFile]::Open($destination,[IO.Compression.ZipArchiveMode]::Create)
  try{
    $prefix=[IO.Path]::GetFullPath($source).TrimEnd('\')+'\'
    foreach($file in Get-ChildItem -LiteralPath $source -File -Recurse){
      $name=$file.FullName.Substring($prefix.Length).Replace('\','/')
      [IO.Compression.ZipFileExtensions]::CreateEntryFromFile($archive,$file.FullName,$name,[IO.Compression.CompressionLevel]::Optimal)|Out-Null
    }
  }finally{$archive.Dispose()}
}
New-ReleaseZip $full $fullZip
New-ReleaseZip $demo $demoZip
function Assert-PackageStructure([string]$archivePath,[bool]$isDemo){
  $archive=[IO.Compression.ZipFile]::OpenRead($archivePath)
  try{
    if($archive.Entries | Where-Object {$_.FullName.Contains('\')} | Select-Object -First 1){throw "Windows-Updater kann ZIP-Pfade mit Backslash nicht lesen: $archivePath"}
    $entries=@($archive.Entries | Where-Object {-not $_.FullName.EndsWith('/')} | ForEach-Object {$_.FullName.Replace('\','/')})
    $expectedTop=if($isDemo){@('app','LiesMich.txt','SehVia PRO starten.vbs')}else{@('Android','Anleitung','Desktop-Windows')}
    $top=@($entries | ForEach-Object {($_ -split '/')[0]} | Sort-Object -Unique)
    if(@($top | Where-Object {$_ -notin $expectedTop}).Count -or @($expectedTop | Where-Object {$_ -notin $top}).Count){throw "Unerwartete oberste ZIP-Ebene in $archivePath`: $($top -join ', ')"}
    if($entries | Where-Object {$_ -match '(^|/)Desktop-Windows/Desktop-Windows(/|$)'} | Select-Object -First 1){throw "Rekursive Desktop-Windows-Verschachtelung in $archivePath"}
    $prefix=if($isDemo){''}else{'Desktop-Windows/'}
    $desktopFiles=@($entries | Where-Object {$_ -match ('^'+[regex]::Escape($prefix)+'[^/]+$')})
    $allowedDesktop=if($isDemo){@('SehVia PRO starten.vbs','LiesMich.txt')}else{@('Desktop-Windows/SehVia PRO starten.vbs')}
    if(@($desktopFiles | Where-Object {$_ -notin $allowedDesktop}).Count){throw "Lose Datei im Windows-Hauptordner von $archivePath`: $($desktopFiles -join ', ')"}
    if($entries -notcontains ($prefix+'app/index.html') -or $entries -notcontains ($prefix+'app/sehvia-bundle.min.js') -or $entries -notcontains ($prefix+'app/SehVia-Desktop-Starten.ps1') -or $entries -notcontains ($prefix+'app/version.json')){throw "App-Startdateien oder Update-Metadaten fehlen in $archivePath"}
    if($entries | Where-Object {$_.EndsWith('.html') -and -not $_.StartsWith($prefix+'app/',[StringComparison]::OrdinalIgnoreCase)} | Select-Object -First 1){throw "Lose HTML-Datei außerhalb von app in $archivePath"}
    if(-not $isDemo){
      $android=@($entries | Where-Object {$_.StartsWith('Android/')})
      if($android.Count -ne 1 -or $android[0] -ne ("Android/SehVia-Android-Update-{0}-Pilot-FINAL.apk" -f $version)){throw "Android-Ordner hat unerwarteten Inhalt in $archivePath"}
      if($entries -notcontains 'Anleitung/SehVia-Handbuch-und-Installation.pdf'){throw "Handbuch fehlt in $archivePath"}
    }
  }finally{$archive.Dispose()}
}
Assert-PackageStructure $fullZip $false
Assert-PackageStructure $demoZip $true
$publish=Join-Path $output 'publish'
New-Item -ItemType Directory -Path $publish -Force | Out-Null
$updateManifest['packageSha256']=(Get-FileHash -LiteralPath $fullZip -Algorithm SHA256).Hash
$updateManifest['androidSha256']=(Get-FileHash -LiteralPath $apk -Algorithm SHA256).Hash
$updateManifest['demoDownloadUrl']=$downloadPrefix+'/SehVia-PRO-Testversion-Demo.zip'
$updateManifest['demoSha256']=(Get-FileHash -LiteralPath $demoZip -Algorithm SHA256).Hash
$updateManifest|ConvertTo-Json -Depth 3|Set-Content -LiteralPath (Join-Path $publish 'version.json') -Encoding utf8
$report=[ordered]@{version=$version;androidApk=$apk;windows=$windows;handbookPdf='Anleitung/SehVia-Handbuch-und-Installation.pdf';updateManifest='app/version.json';packages=@($fullZip,$demoZip);sha256=@{full=(Get-FileHash $fullZip -Algorithm SHA256).Hash;demo=(Get-FileHash $demoZip -Algorithm SHA256).Hash};builtAt=(Get-Date).ToString('o')}
$report|ConvertTo-Json -Depth 5|Set-Content -LiteralPath (Join-Path $output ("package-report-{0}.json" -f $code)) -Encoding utf8
Write-Output 'Desktop-Windows/'
Write-Output '  SehVia PRO starten.vbs'
Write-Output '  app/'
Get-ChildItem -LiteralPath (Join-Path $desktop 'app') -File | Sort-Object Name | ForEach-Object {Write-Output ('    '+$_.Name)}
Clear-ReleaseTarget $stage
$report|ConvertTo-Json -Depth 5
