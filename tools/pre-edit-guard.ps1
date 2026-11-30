param(
    [Parameter(Mandatory = $true, ValueFromRemainingArguments = $true)]
    [string[]]$Files
)

$ErrorActionPreference = 'Stop'
$callerDir = (Get-Location).ProviderPath
$gitRoot = (Split-Path -Parent $PSScriptRoot)

$resolvedTargets = @()
foreach ($rawFile in $Files) {
    if ([string]::IsNullOrWhiteSpace($rawFile)) { continue }
    $fullPath = if ([System.IO.Path]::IsPathRooted($rawFile)) {
        [System.IO.Path]::GetFullPath($rawFile)
    } else {
        [System.IO.Path]::GetFullPath((Join-Path $callerDir $rawFile))
    }

    if (Test-Path -LiteralPath $fullPath) {
        $fullPath = (Get-Item -LiteralPath $fullPath).FullName
    }
    $resolvedTargets += $fullPath
}

$resolvedTargets = @($resolvedTargets | Sort-Object -Unique)

if ($resolvedTargets.Count -eq 0) {
    Write-Error "GUARD_ERROR: Keine gueltigen Zieldateien uebergeben."
    exit 1
}

Push-Location $gitRoot
$acquiredLocks = @()

try {
    $guidPart = [guid]::NewGuid().ToString('N').Substring(0, 6)
    $sessionId = "${PID}_$(Get-Date -Format 'yyyyMMdd_HHmmss_fff')_${guidPart}"
    $manifestPath = Join-Path $env:TEMP "sehvia_guard_${sessionId}.json"
    $sha = [System.Security.Cryptography.SHA256]::Create()

    $plan = @()
    foreach ($fullPath in $resolvedTargets) {
        $normFull = $fullPath -replace '\\', '/'
        $hashBytes = $sha.ComputeHash([System.Text.Encoding]::UTF8.GetBytes($normFull.ToLowerInvariant()))
        $pathHash = [BitConverter]::ToString($hashBytes).Replace('-', '').Substring(0, 16)
        $lockFile = Join-Path $env:TEMP "sehvia_lock_${pathHash}.lock"

        if (Test-Path -LiteralPath $lockFile) {
            $lockItem = Get-Item -LiteralPath $lockFile
            $age = (Get-Date) - $lockItem.LastWriteTime
            $lockContent = (Get-Content -Raw -LiteralPath $lockFile -ErrorAction SilentlyContinue)
            $isDeadProcess = $false

            if ($lockContent -match '^(?<pid>\d+)_') {
                $lockPid = [int]$Matches['pid']
                if (-not (Get-Process -Id $lockPid -ErrorAction SilentlyContinue)) {
                    $isDeadProcess = $true
                }
            }

            if ($isDeadProcess -or ($age.TotalMinutes -gt 45)) {
                Remove-Item -LiteralPath $lockFile -Force -ErrorAction SilentlyContinue
            } else {
                Write-Error "KONFLIKT: '$normFull' ist durch parallelen Agent gesperrt ($lockFile)."
                exit 2
            }
        }

        $plan += [PSCustomObject]@{
            fullPath = $fullPath
            normFull = $normFull
            pathHash = $pathHash
            lockFile = $lockFile
        }
    }

    $records = @()
    foreach ($item in $plan) {
        try {
            $fs = [System.IO.File]::Open($item.lockFile, [System.IO.FileMode]::CreateNew, [System.IO.FileAccess]::Write, [System.IO.FileShare]::None)
            $bytes = [System.Text.Encoding]::UTF8.GetBytes("$sessionId | $($item.normFull)")
            $fs.Write($bytes, 0, $bytes.Length)
            $fs.Close()
            $acquiredLocks += $item.lockFile
        } catch {
            foreach ($lk in $acquiredLocks) { Remove-Item -LiteralPath $lk -Force -ErrorAction SilentlyContinue }
            Write-Error "KONFLIKT: Race-Condition beim Sperren von '$($item.normFull)'."
            exit 2
        }

        $existed = Test-Path -LiteralPath $item.fullPath
        $backupPath = ""
        if ($existed) {
            $leaf = Split-Path -Leaf $item.fullPath
            $backupPath = Join-Path $env:TEMP "sehvia_bak_${sessionId}_$($item.pathHash)_${leaf}"
            Copy-Item -LiteralPath $item.fullPath -Destination $backupPath -Force
        }

        $records += [PSCustomObject]@{
            file       = $item.fullPath
            lockFile   = $item.lockFile
            existed    = $existed
            backupPath = $backupPath
        }
    }

    $manifestObj = [PSCustomObject]@{
        sessionId = $sessionId
        attempt   = 0
        items     = [array]$records
    }

    $manifestObj | ConvertTo-Json -Depth 4 | Out-File -LiteralPath $manifestPath -Encoding utf8
    Write-Host "GUARD_OK | MANIFEST=$manifestPath"
}
catch {
    foreach ($lk in $acquiredLocks) { Remove-Item -LiteralPath $lk -Force -ErrorAction SilentlyContinue }
    Write-Error "GUARD_ERROR: $($_.Exception.Message)"
    exit 1
}
finally {
    Pop-Location
}