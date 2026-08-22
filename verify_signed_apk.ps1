param(
    [Parameter(Mandatory = $true)][string]$ApkPath
)

$projectRoot = "C:\Users\konta\Documents\Codex\2026-08-18\wa\work"
$env:JAVA_HOME = Join-Path $projectRoot "android-tools\jdk\unpacked\jdk-17.0.20+8"
$env:Path = "$env:JAVA_HOME\bin;$env:Path"
$signer = Join-Path $projectRoot "android-tools\sdk\build-tools\35.0.0\apksigner.bat"

& $signer verify --verbose --print-certs $ApkPath
exit $LASTEXITCODE
