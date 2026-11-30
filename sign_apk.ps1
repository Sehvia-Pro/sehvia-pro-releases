param(
    [Parameter(Mandatory = $true)][string]$InputApk,
    [Parameter(Mandatory = $true)][string]$OutputApk
)

$projectRoot = "C:\Users\konta\Documents\Codex\2026-08-18\wa\work"
$hintPath = Join-Path $projectRoot "SehVia-Android-App\signing\SIGNATUR-HINWEIS.txt"
$keyStore = Join-Path $projectRoot "SehVia-Android-App\signing\sehvia-upload.jks"
$signer = Join-Path $projectRoot "android-tools\sdk\build-tools\35.0.0\apksigner.bat"
$env:JAVA_HOME = Join-Path $projectRoot "android-tools\jdk\unpacked\jdk-17.0.20+8"
$env:Path = "$env:JAVA_HOME\bin;$env:Path"
$hint = Get-Content -LiteralPath $hintPath
$keyAlias = (($hint | Where-Object { $_ -match '^Alias\s*:' } | Select-Object -First 1) -split ':', 2)[1].Trim()
$password = (($hint | Where-Object { $_ -match '^Passwort\s*:' } | Select-Object -First 1) -split ':', 2)[1].Trim()

if (-not $keyAlias -or -not $password) {
    throw "Signatur-Alias oder Passwort fehlt."
}

& $signer sign `
    --ks $keyStore `
    --ks-key-alias $keyAlias `
    --ks-pass "pass:$password" `
    --key-pass "pass:$password" `
    --out $OutputApk `
    $InputApk

exit $LASTEXITCODE
