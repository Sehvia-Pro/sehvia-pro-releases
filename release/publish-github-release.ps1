param([switch]$PrepareOnly)
$ErrorActionPreference='Stop'
$root=Split-Path -Parent $PSScriptRoot
$config=Get-Content -LiteralPath (Join-Path $PSScriptRoot 'version.json') -Raw | ConvertFrom-Json
$version=[string]$config.versionName
if($version -notmatch '^\d+\.\d+\.\d+$'){throw 'Ungültige Release-Version.'}
$repo='Sehvia-Pro/sehvia-pro-releases'
$base="https://github.com/$repo/releases/latest/download"
$tag="v$version"
$apkName="SehVia-Android-Update-$version-Pilot-FINAL.apk"
$zipName="SehVia-PRO-Komplettpaket-v$version.zip"
$apk=Join-Path $root ("apk_build_{0}_pilot_release/{1}" -f $config.versionCode,$apkName)
$zip=Join-Path $PSScriptRoot $zipName
$demo=Join-Path $PSScriptRoot 'SehVia-PRO-Testversion-Demo.zip'
$aab=Join-Path $PSScriptRoot ("playstore/SehVia-PRO-PlayStore-v{0}.aab" -f $version)
$video=Join-Path $PSScriptRoot 'web/sehvia-pro/assets/sehvia-pro-tablet-demo.mp4'
$poster=Join-Path $PSScriptRoot 'web/sehvia-pro/assets/sehvia-pro-tablet-poster.png'
$publish=Join-Path $PSScriptRoot 'publish'
$manifestPath=Join-Path $publish 'version.json'
$latestZip=Join-Path $publish 'SehVia-PRO-Komplettpaket-latest.zip'
$latestApk=Join-Path $publish 'SehVia-Android-Update-latest.apk'
foreach($path in @($apk,$zip,$demo,$aab,$manifestPath)){if(-not(Test-Path -LiteralPath $path -PathType Leaf)){throw "Build-Datei fehlt: $path"}}
$manifest=Get-Content -LiteralPath $manifestPath -Raw | ConvertFrom-Json
if($manifest.version -ne $version -or $manifest.androidDownloadUrl -ne "$base/SehVia-Android-Update-latest.apk" -or $manifest.packageDownloadUrl -ne "$base/SehVia-PRO-Komplettpaket-latest.zip" -or $manifest.demoDownloadUrl -ne "$base/SehVia-PRO-Testversion-Demo.zip"){throw 'Release-Manifest passt nicht zu Version und GitHub-Downloadadressen. Build erneut ausführen.'}
foreach($pair in @(@($apk,'androidSha256'),@($zip,'packageSha256'),@($demo,'demoSha256'))){if((Get-FileHash -LiteralPath $pair[0] -Algorithm SHA256).Hash -ne [string]$manifest.($pair[1])){throw "SHA-256-Abweichung: $($pair[0])"}}
if(-not(Test-Path -LiteralPath $latestZip) -or (Get-FileHash -LiteralPath $zip -Algorithm SHA256).Hash -ne (Get-FileHash -LiteralPath $latestZip -Algorithm SHA256).Hash){Copy-Item -LiteralPath $zip -Destination $latestZip -Force}
if(-not(Test-Path -LiteralPath $latestApk) -or (Get-FileHash -LiteralPath $apk -Algorithm SHA256).Hash -ne (Get-FileHash -LiteralPath $latestApk -Algorithm SHA256).Hash){Copy-Item -LiteralPath $apk -Destination $latestApk -Force}
$assets=@($manifestPath,$demo,$zip,$latestZip,$apk,$latestApk,$aab)
if(Test-Path -LiteralPath $video -PathType Leaf){$assets+=,$video}
if(Test-Path -LiteralPath $poster -PathType Leaf){$assets+=,$poster}
foreach($asset in $assets){if((Get-Item -LiteralPath $asset).Length -eq 0){throw "Leere Release-Datei: $asset"}}
Write-Host "$($assets.Count) Release-Dateien vorbereitet: $tag"
if($PrepareOnly){return}
$portable='C:\Users\konta\AppData\Local\SehVia\Tools\gh-2.106.0\bin\gh.exe'
$gh=(Get-Command gh -ErrorAction SilentlyContinue | Select-Object -ExpandProperty Source -First 1)
if(-not $gh -and (Test-Path -LiteralPath $portable)){$gh=$portable}
if(-not $gh){throw 'GitHub CLI fehlt. gh installieren oder portable gh.exe bereitstellen.'}
$login=(& $gh api user --jq .login 2>$null)
if($LASTEXITCODE -ne 0){throw 'GitHub-Anmeldung fehlt. Einmal gh auth login --web ausführen.'}
if($login.Trim() -ine 'Sehvia-Pro'){throw "Angemeldetes GitHub-Konto ist $login, erwartet Sehvia-Pro."}
$repoJson=(& $gh repo view $repo --json nameWithOwner,visibility 2>$null)
if($LASTEXITCODE -ne 0){
  & $gh repo create $repo --public --add-readme --description 'Fertige SehVia PRO App-Updates und Download-Pakete'
  if($LASTEXITCODE -ne 0){throw 'Öffentliches GitHub-Repository konnte nicht angelegt werden.'}
  $repoJson=(& $gh repo view $repo --json nameWithOwner,visibility)
  if($LASTEXITCODE -ne 0){throw 'Neues GitHub-Repository konnte nicht geprüft werden.'}
}
$repoInfo=$repoJson|ConvertFrom-Json
if($repoInfo.visibility -ne 'PUBLIC' -or $repoInfo.nameWithOwner -ine $repo){throw 'Repository ist nicht das erwartete öffentliche Release-Repository.'}
try{$ErrorActionPreference='Continue';$existing=(& $gh release view $tag --repo $repo --json isDraft 2>$null)}finally{$ErrorActionPreference='Stop'}
if($LASTEXITCODE -eq 0){
  $release=$existing | ConvertFrom-Json
  if(-not $release.isDraft){throw "Release $tag ist bereits veröffentlicht; bestehende öffentliche Dateien werden nicht überschrieben."}
  & $gh release upload $tag @assets --repo $repo --clobber
  if($LASTEXITCODE -ne 0){throw 'Upload zum bestehenden Entwurf fehlgeschlagen.'}
}else{
  & $gh release create $tag @assets --repo $repo --draft --title "SehVia PRO $version" --notes ([string]$manifest.releaseNotes)
  if($LASTEXITCODE -ne 0){throw 'GitHub-Release-Entwurf konnte nicht erstellt werden.'}
}
$remote=(& $gh release view $tag --repo $repo --json assets | ConvertFrom-Json)
if($LASTEXITCODE -ne 0){throw 'GitHub-Assets konnten nicht geprüft werden.'}
foreach($asset in $assets){
  $name=Split-Path -Leaf $asset
  $entry=$remote.assets | Where-Object name -eq $name | Select-Object -First 1
  if(-not $entry -or [long]$entry.size -ne (Get-Item -LiteralPath $asset).Length){throw "GitHub-Asset fehlt oder Größe weicht ab: $name"}
}
& $gh release edit $tag --repo $repo --draft=false --latest
if($LASTEXITCODE -ne 0){throw 'Release-Entwurf konnte nicht veröffentlicht werden.'}
$liveResponse=Invoke-WebRequest -Uri "$base/version.json" -UseBasicParsing -Headers @{'User-Agent'='SehVia-Release-Publisher'} -MaximumRedirection 10
$liveText=if($liveResponse.Content -is [byte[]]){[Text.Encoding]::UTF8.GetString($liveResponse.Content)}else{[string]$liveResponse.Content}
$live=$liveText.TrimStart([char]0xfeff) | ConvertFrom-Json
if($live.version -ne $version -or $live.packageSha256 -ne $manifest.packageSha256 -or $live.androidSha256 -ne $manifest.androidSha256){throw 'Öffentliches version.json stimmt nicht mit dem Build überein.'}
$existingManifest=(& $gh api "repos/$repo/contents/version.json?ref=main" 2>$null)
$contents=@{message="Update version.json for $tag";branch='main';content=[Convert]::ToBase64String([IO.File]::ReadAllBytes($manifestPath))}
if($LASTEXITCODE -eq 0){$contents.sha=([string](($existingManifest | ConvertFrom-Json).sha))}
$contentsResponse=($contents | ConvertTo-Json -Compress -Depth 3) | & $gh api -X PUT "repos/$repo/contents/version.json" --input -
if($LASTEXITCODE -ne 0 -or -not $contentsResponse){throw 'version.json konnte nicht im main-Branch veröffentlicht werden.'}
$rawUrl="https://raw.githubusercontent.com/$repo/main/version.json"
$rawResponse=Invoke-WebRequest -Uri $rawUrl -UseBasicParsing -Headers @{'User-Agent'='SehVia-Release-Publisher'}
$rawText=if($rawResponse.Content -is [byte[]]){[Text.Encoding]::UTF8.GetString($rawResponse.Content)}else{[string]$rawResponse.Content}
$raw=$rawText.TrimStart([char]0xfeff) | ConvertFrom-Json
if($rawResponse.StatusCode -ne 200 -or $raw.version -ne $version -or $raw.packageSha256 -ne $manifest.packageSha256 -or $raw.androidSha256 -ne $manifest.androidSha256){throw 'Repository-version.json stimmt nicht mit dem Build überein.'}
Write-Host "Veröffentlicht und geprüft: $rawUrl"
