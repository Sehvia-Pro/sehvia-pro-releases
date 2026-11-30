param(
    [Parameter(Mandatory = $true)]
    [string]$Manifest,

    [switch]$Rollback
)

$ErrorActionPreference = 'Stop'
$projectRoot = Split-Path -Parent $PSScriptRoot
Push-Location $projectRoot

$script:Es2021Pattern = '(?<api>\bstructuredClone\s*\(|(?<![\w$])\.at\s*\(|Object\.hasOwn\s*\(|Array\.prototype\.(toSorted|toReversed|toSpliced|with)\b|\.(toSorted|toReversed|toSpliced)\s*\()'

function Get-TouchedLineSet([string]$filePath, [bool]$existedBefore, [string]$backupPath) {
    $exact = New-Object 'System.Collections.Generic.HashSet[int]'
    $fuzzy = New-Object 'System.Collections.Generic.HashSet[int]'

    if (-not $existedBefore) {
        return [PSCustomObject]@{ CheckAll = $true; Exact = $exact; Fuzzy = $fuzzy }
    }

    if ($backupPath -and (Test-Path -LiteralPath $backupPath)) {
        $oldLines = @(Get-Content -LiteralPath $backupPath)
        $newLines = @(Get-Content -LiteralPath $filePath)
        $diff = Compare-Object -ReferenceObject $oldLines -DifferenceObject $newLines
        foreach ($d in $diff) {
            if ($d.SideIndicator -eq '=>') {
                $idx = [Array]::IndexOf($newLines, $d.InputObject)
                if ($idx -ge 0) {
                    $lineNum = $idx + 1
                    [void]$exact.Add($lineNum)
                    for ($f = [Math]::Max(1, $lineNum - 3); $f -le ($lineNum + 3); $f++) {
                        [void]$fuzzy.Add($f)
                    }
                }
            }
        }
        return [PSCustomObject]@{ CheckAll = $false; Exact = $exact; Fuzzy = $fuzzy }
    }

    return [PSCustomObject]@{ CheckAll = $true; Exact = $exact; Fuzzy = $fuzzy }
}

function Strip-JsCommentsPreserveStrings([string]$code) {
    $pattern = '(?<str>" (?: \\. | [^"\\] )* " | \x27 (?: \\. | [^\x27\\] )* \x27 | ` (?: \\. | [^`\\] )* `) | (/\*[\s\S]*?\*/ | //[^\r\n]*)'
    return [regex]::Replace($code, $pattern, {
        param($m)
        if ($m.Groups['str'].Success) { return $m.Groups['str'].Value }
        return ''
    }, [System.Text.RegularExpressions.RegexOptions]::IgnorePatternWhitespace)
}

function Test-LockOwnership($lockFile, $sessionId) {
    if (-not $lockFile -or -not (Test-Path -LiteralPath $lockFile)) { return $false }
    if ([string]::IsNullOrWhiteSpace($sessionId)) { return $true }
    try {
        $content = (Get-Content -Raw -LiteralPath $lockFile -ErrorAction Stop).Trim()
        return $content.StartsWith("$sessionId |")
    } catch {
        return $false
    }
}

function Clear-Guards($items, $sessionId) {
    foreach ($it in $items) {
        if (Test-LockOwnership $it.lockFile $sessionId) {
            Remove-Item -LiteralPath $it.lockFile -Force -ErrorAction SilentlyContinue
        }
        if ($it.backupPath -and (Test-Path -LiteralPath $it.backupPath)) {
            Remove-Item -LiteralPath $it.backupPath -Force -ErrorAction SilentlyContinue
        }
    }
    if (Test-Path -LiteralPath $Manifest) {
        Remove-Item -LiteralPath $Manifest -Force -ErrorAction SilentlyContinue
    }
}

function Invoke-Restore($items, $sessionId) {
    foreach ($it in $items) {
        $f = $it.file
        if (($it.lockFile) -and (Test-Path -LiteralPath $it.lockFile) -and (-not (Test-LockOwnership $it.lockFile $sessionId))) {
            Write-Warning "Uebersprungen beim Rollback (Lock inzwischen von anderem Agent uebernommen): $f"
            continue
        }
        if (-not $it.existed) {
            if (Test-Path -LiteralPath $f) { Remove-Item -LiteralPath $f -Force }
        } elseif ($it.backupPath -and (Test-Path -LiteralPath $it.backupPath)) {
            Copy-Item -LiteralPath $it.backupPath -Destination $f -Force
        }
    }
    Clear-Guards $items $sessionId
}
function Fail-OwnError($state, $items, [string]$message) {
    $state.attempt = [int]$state.attempt + 1
    if ($state.attempt -ge 2) {
        Invoke-Restore $items $state.sessionId
        Write-Error "HARD_CUT_ROLLBACK (Versuch 2 fehlgeschlagen -> automatischer Reset ausgefuehrt): $message"
        exit 4
    } else {
        $state | ConvertTo-Json -Depth 4 | Out-File -LiteralPath $Manifest -Encoding utf8
        Write-Error "EIGENER_FEHLER (Versuch 1/2): $message"
        exit 1
    }
}

try {
    if (-not (Test-Path -LiteralPath $Manifest)) {
        Write-Error "VERIFY_ERROR: Manifest nicht gefunden ($Manifest)."
        exit 1
    }

    $state = Get-Content -Raw -LiteralPath $Manifest | ConvertFrom-Json
    $items = @($state.items)
    $sessionId = [string]$state.sessionId

    if ($Rollback) {
        Invoke-Restore $items $sessionId
        Write-Host "ROLLBACK_OK: Ausgangszustand exakt wiederhergestellt und eigene TEMP-Locks bereinigt."
        exit 0
    }

    $hasNode = [bool](Get-Command node -ErrorAction SilentlyContinue)
    $anyFileChanged = $false

    foreach ($it in $items) {
        $f = $it.file
        $existsNow = Test-Path -LiteralPath $f

        if (-not $it.existed -and $existsNow) {
            $anyFileChanged = $true
        } elseif ($it.existed -and (-not $existsNow)) {
            $anyFileChanged = $true
        } elseif ($it.existed -and $existsNow -and $it.backupPath -and (Test-Path -LiteralPath $it.backupPath)) {
            $hOld = (Get-FileHash -LiteralPath $it.backupPath -Algorithm SHA256).Hash
            $hNew = (Get-FileHash -LiteralPath $f -Algorithm SHA256).Hash
            if ($hOld -ne $hNew) { $anyFileChanged = $true }
        }

        if (-not $existsNow) { continue }

        if ($it.existed -and $it.backupPath -and (Test-Path -LiteralPath $it.backupPath)) {
            Write-Host "Geaenderte Datei geprueft: $f"
        } else {
            Write-Host "Neue Datei angelegt: $f"
        }

        if ($f -like '*.json') {
            try {
                Get-Content -Raw -LiteralPath $f | ConvertFrom-Json | Out-Null
            } catch {
                $shortJsonErr = ($_.Exception.Message -split '\r?\n' | Select-Object -First 3) -join ' | '
                Fail-OwnError $state $items "Ungueltiges JSON in '$f' - $shortJsonErr"
            }
        }

        if ($f -like '*.css') {
            $cssRaw = Get-Content -Raw -LiteralPath $f
            $cssClean = [regex]::Replace($cssRaw, '/\*[\s\S]*?\*/|"(?:\\.|[^"\\])*"|\x27(?:\\.|[^\x27\\])*\x27', '')
            $openCount  = ([regex]::Matches($cssClean, '\{')).Count
            $closeCount = ([regex]::Matches($cssClean, '\}')).Count
            if ($openCount -ne $closeCount) {
                Fail-OwnError $state $items "CSS-Klammerfehler in '$f' ({ = $openCount vs. } = $closeCount)."
            }
        }

        if ($f -like '*.js') {
            $lineInfo = Get-TouchedLineSet $f ([bool]$it.existed) ([string]$it.backupPath)

            if (-not $hasNode) { $jsClean = Strip-JsCommentsPreserveStrings (Get-Content -Raw -LiteralPath $f); $jsClean = [regex]::Replace($jsClean, '"(?:\\.|[^"\\])*"|\x27(?:\\.|[^\x27\\])*\x27|`(?:\\.|[^`\\])*`', ''); if (([regex]::Matches($jsClean, '\{').Count -ne [regex]::Matches($jsClean, '\}').Count) -or ([regex]::Matches($jsClean, '\(').Count -ne [regex]::Matches($jsClean, '\)').Count)) { Fail-OwnError $state $items "JS-Klammerfehler in '$f' (ohne Node erkannt)." } }
            if ($hasNode) {
                $nodeOut = (& node --check $f 2>&1 | Out-String).Trim()
                if ($LASTEXITCODE -ne 0) {
                    $errLine = 0
                    if ($nodeOut -match ':(?<line>\d+)(?::\d+)?\r?\n') {
                        $errLine = [int]$Matches['line']
                    }
                    $firstMsg = ($nodeOut -split '\r?\n' | Select-Object -First 3) -join ' | '
                    $isUnclosedBlock = $nodeOut -match 'Unexpected end of input'

                    if ((-not $lineInfo.CheckAll) -and (-not $isUnclosedBlock) -and $errLine -gt 0 -and (-not $lineInfo.Fuzzy.Contains($errLine))) {
                        Write-Error "FREMD_FEHLER in '$f' (Zeile $errLine ausserhalb eigener Edits): $firstMsg"
                        exit 3
                    } else {
                        Fail-OwnError $state $items "Syntaxfehler in '$f' (Zeile $errLine): $firstMsg"
                    }
                }
            }

            $rawJs = Get-Content -Raw -LiteralPath $f
            $cleanJsLines = (Strip-JsCommentsPreserveStrings $rawJs) -split '\r?\n'
            for ($i = 0; $i -lt $cleanJsLines.Count; $i++) {
                $lineNum = $i + 1
                if ($lineInfo.CheckAll -or $lineInfo.Exact.Contains($lineNum)) {
                    if ($cleanJsLines[$i] -match $script:Es2021Pattern) {
                        $badApi = $Matches['api']
                        Fail-OwnError $state $items "ES2020-Verstoss in '$f' (Zeile $lineNum): Nicht-ES2020-API erkannt ('$badApi')."
                    }
                }
            }
        }

        if ($f -like '*.html') {
            $html = Get-Content -Raw -LiteralPath $f
            $lineInfo = Get-TouchedLineSet $f ([bool]$it.existed) ([string]$it.backupPath)
            $pattern = '(?is)<script(?![^>]*\bsrc=)(?![^>]*\btype=["\x27](?!text/javascript|module))(?<attrs>[^>]*)>(?<code>.*?)</script>'

            foreach ($m in [regex]::Matches($html, $pattern)) {
                $attrs = $m.Groups['attrs'].Value
                $rawCode = $m.Groups['code'].Value
                $code = $rawCode -replace '^\s*<!--.*?\r?\n', '' -replace '//\s*-->\s*$', ''
                if ([string]::IsNullOrWhiteSpace($code)) { continue }

                $prefix = $html.Substring(0, $m.Groups['code'].Index)
                $baseLine = ([regex]::Matches($prefix, '\n')).Count + 1

                $cleanInlineLines = (Strip-JsCommentsPreserveStrings $rawCode) -split '\r?\n'
                for ($j = 0; $j -lt $cleanInlineLines.Count; $j++) {
                    $absLine = $baseLine + $j
                    if ($lineInfo.CheckAll -or $lineInfo.Exact.Contains($absLine)) {
                        if ($cleanInlineLines[$j] -match $script:Es2021Pattern) {
                            $badApi = $Matches['api']
                            Fail-OwnError $state $items "ES2020-Verstoss in Inline-JS von '$f' (Zeile $absLine): Nicht-ES2020-API erkannt ('$badApi')."
                        }
                    }
                }

                if (-not $hasNode) { $jsClean = Strip-JsCommentsPreserveStrings (Get-Content -Raw -LiteralPath $f); $jsClean = [regex]::Replace($jsClean, '"(?:\\.|[^"\\])*"|\x27(?:\\.|[^\x27\\])*\x27|`(?:\\.|[^`\\])*`', ''); if (([regex]::Matches($jsClean, '\{').Count -ne [regex]::Matches($jsClean, '\}').Count) -or ([regex]::Matches($jsClean, '\(').Count -ne [regex]::Matches($jsClean, '\)').Count)) { Fail-OwnError $state $items "JS-Klammerfehler in '$f' (ohne Node erkannt)." } }
            if ($hasNode) {
                    $res = if ($attrs -match '\btype=["\x27]module["\x27]') {
                        ($code | & node --input-type=module --check 2>&1 | Out-String).Trim()
                    } else {
                        ($code | & node --check 2>&1 | Out-String).Trim()
                    }
                    if ($LASTEXITCODE -ne 0) {
                        $shortErr = ($res -split '\r?\n' | Select-Object -First 3) -join ' | '
                        Fail-OwnError $state $items "Inline-JS-Syntaxfehler in '$f': $shortErr"
                    }
                }
            }
        }
    }

    if (-not $anyFileChanged) {
        Fail-OwnError $state $items "No-Op: Keine Aenderung an den Zieldateien erkannt."
    }

    Clear-Guards $items $sessionId
    Write-Host "VERIFY_OK: Pruefung bestanden, TEMP-Backups und Locks bereinigt."
}
finally {
    Pop-Location
}