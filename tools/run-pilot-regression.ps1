param([switch]$IncludeAll)
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$node = 'C:\Users\konta\.cache\codex-runtimes\codex-primary-runtime\dependencies\node\bin\node.exe'
if (-not (Test-Path -LiteralPath $node)) { $node = 'node' }
$required = @(
  'brillenpass-batch-print.test.js',
  'central-completion-31065.test.js',
  'finance-payments-installments.test.js',
  'integration-qa.test.js',
  'draft-delete-refraction-preservation.test.js',
  'simplybook-customer-link.test.js',
  'touch-response-performance.test.js',
  'customer-record-31489.test.js',
  'tablet-performance-31490.test.js',
  'pilot-release-safety.test.js'
)
if ($IncludeAll) {
  $all = Get-ChildItem (Join-Path $root 'tmp/integration-qa') -Filter '*.test.js' | ForEach-Object Name
  $browserFirst = @('settings-license-ui-31465.test.js','label-preview-31486.test.js')
  $required = @($browserFirst | Where-Object { $_ -in $all }) + @($all | Where-Object { $_ -notin $browserFirst })
}
$results = @()
foreach ($name in $required) {
  $path = Join-Path $root ('tmp/integration-qa/' + $name)
  if (-not (Test-Path -LiteralPath $path)) { throw "Pflichttest fehlt: $name" }
  & $node $path
  $results += [pscustomobject]@{ test=$name; exitCode=$LASTEXITCODE }
  if ($LASTEXITCODE -ne 0) { throw "Test fehlgeschlagen: $name" }
}
$results | ConvertTo-Json | Set-Content -LiteralPath (Join-Path $root 'release/test-results.json') -Encoding utf8
Write-Output ("Regression bestanden: {0} Testdateien" -f $results.Count)
