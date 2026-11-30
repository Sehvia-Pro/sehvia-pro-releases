param(
  [string]$Keystore = 'C:\Users\konta\Documents\Codex\2026-08-18\wa\work\SehVia-Android-App\signing\sehvia-upload.jks',
  [string]$SigningHint = 'C:\Users\konta\Documents\Codex\2026-08-18\wa\work\SehVia-Android-App\signing\SIGNATUR-HINWEIS.txt'
)
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$version = Get-Content (Join-Path $root 'release/version.json') -Raw | ConvertFrom-Json
& node (Join-Path $root 'tools/build-web-assets.js') --playstore
if ($LASTEXITCODE -ne 0) { throw 'Play-Store-Web-Asset-Build fehlgeschlagen.' }
if (-not (Test-Path -LiteralPath $Keystore) -or -not (Test-Path -LiteralPath $SigningHint)) { throw 'Upload-Keystore oder Signaturhinweis fehlt.' }
$hint = Get-Content -LiteralPath $SigningHint
$aliasLine = $hint | Where-Object { $_ -match '^Alias:' } | Select-Object -First 1
$passwordLine = $hint | Where-Object { $_ -match '^Passwort:' } | Select-Object -First 1
if (-not $aliasLine -or -not $passwordLine) { throw 'Alias oder Passwort im Signaturhinweis fehlt.' }
$env:SEHVIA_UPLOAD_KEYSTORE = $Keystore
$env:SEHVIA_UPLOAD_ALIAS = ($aliasLine -replace '^Alias:\s*','').Trim()
$env:SEHVIA_UPLOAD_PASSWORD = ($passwordLine -replace '^Passwort:\s*','').Trim()
$env:JAVA_HOME = 'C:\Users\konta\Documents\Codex\2026-08-18\wa\work\android-tools\jdk\unpacked\jdk-17.0.20+8'
$env:ANDROID_HOME = Join-Path $env:LOCALAPPDATA 'Android\Sdk'
$env:GRADLE_USER_HOME = Join-Path $env:TEMP 'sehvia-play-tools\gradle-cache'
$env:JAVA_TOOL_OPTIONS = '-Djavax.net.ssl.trustStoreType=Windows-ROOT'
try {
  & (Join-Path $root 'android/gradlew.bat') --project-dir (Join-Path $root 'android') :app:bundleRelease --no-daemon
  if ($LASTEXITCODE -ne 0) { throw 'Gradle bundleRelease fehlgeschlagen.' }
  $source = Join-Path $root 'android/app/build/outputs/bundle/release/app-release.aab'
  if (-not (Test-Path -LiteralPath $source)) { throw 'Gradle hat kein AAB ausgegeben.' }
  $destination = Join-Path $root ("release/playstore/SehVia-PRO-PlayStore-v{0}.aab" -f $version.versionName)
  New-Item -ItemType Directory -Force -Path (Split-Path -Parent $destination) | Out-Null
  Copy-Item -LiteralPath $source -Destination $destination -Force
  $env:JAVA_TOOL_OPTIONS = ''
  $verification = & (Join-Path $env:JAVA_HOME 'bin/jarsigner.exe') -verify $destination 2>&1
  if ($LASTEXITCODE -ne 0 -or -not (($verification -join "`n") -match 'jar verified\.')) { throw 'AAB-Signaturprüfung fehlgeschlagen.' }
  Add-Type -AssemblyName System.IO.Compression.FileSystem
  $bundle = [IO.Compression.ZipFile]::OpenRead($destination)
  try {
    $web = Join-Path $root ("release/web-assets-{0}/playstore" -f $version.versionCode)
    foreach ($asset in Get-ChildItem -LiteralPath $web -File) {
      $entry = $bundle.GetEntry('base/assets/www/' + $asset.Name)
      if (-not $entry) { throw "AAB-Asset fehlt: $($asset.Name)" }
      $stream = $entry.Open()
      try { $packedHash = (Get-FileHash -InputStream $stream -Algorithm SHA256).Hash }
      finally { $stream.Dispose() }
      if ($packedHash -ne (Get-FileHash -LiteralPath $asset.FullName -Algorithm SHA256).Hash) { throw "AAB-Asset weicht von der Quelle ab: $($asset.Name)" }
    }
  } finally { $bundle.Dispose() }
  Write-Output 'AAB-Signatur bestätigt (jarsigner).'
  Write-Output 'AAB-Web-Assets mit den Quellen abgeglichen.'
  Write-Output "AAB: $destination"
} finally {
  Remove-Item Env:SEHVIA_UPLOAD_KEYSTORE,Env:SEHVIA_UPLOAD_ALIAS,Env:SEHVIA_UPLOAD_PASSWORD -ErrorAction SilentlyContinue
}
