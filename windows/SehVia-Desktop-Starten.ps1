param([switch]$Serve,[switch]$ServeLegacyRedirect,[switch]$BrowserTab)
$ErrorActionPreference = 'Stop'
$root = [IO.Path]::GetFullPath($PSScriptRoot)
$port = 4173
$baseUrl = "http://127.0.0.1:$port"
$identity = [Convert]::ToBase64String([Security.Cryptography.SHA256]::Create().ComputeHash([Text.Encoding]::UTF8.GetBytes($root.ToUpperInvariant()))).TrimEnd('=').Replace('+','-').Replace('/','_')

function Send-SehViaResponse($stream, [int]$status, [string]$type, [byte[]]$content, [bool]$headOnly) {
  $reason = @{200='OK';400='Bad Request';403='Forbidden';404='Not Found';405='Method Not Allowed'}[$status]
  $header = "HTTP/1.1 $status $reason`r`nContent-Type: $type`r`nContent-Length: $($content.Length)`r`nCache-Control: no-cache`r`nX-Content-Type-Options: nosniff`r`nConnection: close`r`n`r`n"
  $bytes = [Text.Encoding]::ASCII.GetBytes($header)
  $stream.Write($bytes,0,$bytes.Length)
  if (-not $headOnly -and $content.Length) { $stream.Write($content,0,$content.Length) }
  $stream.Flush()
}

function Send-SehViaRedirect($stream, [string]$location) {
  $bytes = [Text.Encoding]::ASCII.GetBytes("HTTP/1.1 302 Found`r`nLocation: $location`r`nContent-Length: 0`r`nCache-Control: no-store`r`nConnection: close`r`n`r`n")
  $stream.Write($bytes,0,$bytes.Length)
  $stream.Flush()
}

function Get-SehViaHealth {
  try {
    $request = [Net.HttpWebRequest][Net.WebRequest]::Create("$baseUrl/__sehvia/health")
    $request.Proxy = $null
    $request.Timeout = 600
    $request.ReadWriteTimeout = 600
    $response = $request.GetResponse()
    try { $reader = New-Object IO.StreamReader($response.GetResponseStream()); try { return $reader.ReadToEnd() } finally { $reader.Dispose() } }
    finally { $response.Dispose() }
  } catch { return '' }
}

function Invoke-SehViaSelfUpdate {
  $parent=Split-Path -Parent $root
  $suffix=[Guid]::NewGuid().ToString('N')
  $archivePath=Join-Path ([IO.Path]::GetTempPath()) ("SehVia-Update-$suffix.zip")
  $newApp=Join-Path $parent ("app.update-$suffix")
  $oldApp=Join-Path $parent ("app.backup-$suffix")
  $swapped=$false
  try {
    $client=New-Object Net.WebClient
    try {
      $manifestText=$client.DownloadString('https://raw.githubusercontent.com/Sehvia-Pro/sehvia-pro-releases/main/version.json')
      if ([string]$client.ResponseHeaders['Content-Type'] -match 'text/html|application/xhtml\+xml' -or $manifestText.TrimStart().StartsWith('<')) { throw 'Die Update-Adresse liefert HTML statt JSON. Bitte Netzwerk oder Update-Adresse prüfen.' }
      try { $manifest=$manifestText | ConvertFrom-Json -ErrorAction Stop }
      catch { throw 'Die Update-Adresse liefert kein gültiges JSON. Bitte Netzwerk oder Update-Adresse prüfen.' }
      $url=[Uri]::new([string]$manifest.packageDownloadUrl)
      if ($url.Scheme -ne 'https' -or $url.Host -ne 'github.com' -or $url.UserInfo -or $url.AbsolutePath -ne '/Sehvia-Pro/sehvia-pro-releases/releases/latest/download/SehVia-PRO-Komplettpaket-latest.zip') { throw 'Ungültige Paketadresse im Update-Manifest.' }
      if ([string]$manifest.packageSha256 -notmatch '^[0-9a-fA-F]{64}$') { throw 'Die SHA-256-Prüfsumme fehlt im Update-Manifest.' }
      $client.DownloadFile($url,$archivePath)
    } finally { $client.Dispose() }
    if ((Get-FileHash -LiteralPath $archivePath -Algorithm SHA256).Hash -ne [string]$manifest.packageSha256) { throw 'Die ZIP-Prüfsumme stimmt nicht überein.' }
    Add-Type -AssemblyName System.IO.Compression.FileSystem
    $archive=[IO.Compression.ZipFile]::OpenRead($archivePath)
    try {
      New-Item -ItemType Directory -Path $newApp | Out-Null
      $prefix='Desktop-Windows/app/'
      $count=0
      foreach ($entry in $archive.Entries) {
        if (-not $entry.FullName.StartsWith($prefix,[StringComparison]::Ordinal)) { continue }
        $relative=$entry.FullName.Substring($prefix.Length)
        if (-not $relative -or $relative.EndsWith('/')) { continue }
        if ($relative.Contains('..') -or $relative.Contains('\') -or $relative.StartsWith('/')) { throw 'Unsicherer Dateipfad im Update-Paket.' }
        $destination=[IO.Path]::GetFullPath((Join-Path $newApp $relative.Replace('/',[IO.Path]::DirectorySeparatorChar)))
        if (-not $destination.StartsWith($newApp+[IO.Path]::DirectorySeparatorChar,[StringComparison]::OrdinalIgnoreCase)) { throw 'Datei außerhalb des Update-Ziels.' }
        $directory=Split-Path -Parent $destination
        if (-not (Test-Path -LiteralPath $directory)) { New-Item -ItemType Directory -Path $directory -Force | Out-Null }
        $source=$entry.Open();$target=[IO.File]::Create($destination)
        try { $source.CopyTo($target) } finally { $target.Dispose();$source.Dispose() }
        $count++
      }
      if ($count -lt 5 -or -not(Test-Path -LiteralPath (Join-Path $newApp 'index.html')) -or -not(Test-Path -LiteralPath (Join-Path $newApp 'sehvia-bundle.min.js')) -or -not(Test-Path -LiteralPath (Join-Path $newApp 'SehVia-Desktop-Starten.ps1'))) { throw 'Das Update-Paket enthält keine vollständige Windows-App.' }
    } finally { $archive.Dispose() }
    [IO.Directory]::Move($root,$oldApp)
    try { [IO.Directory]::Move($newApp,$root);$swapped=$true }
    catch { [IO.Directory]::Move($oldApp,$root);throw }
    return @{ok=$true;version=[string]$manifest.version;backup=$oldApp}
  } finally {
    if (Test-Path -LiteralPath $archivePath) { Remove-Item -LiteralPath $archivePath -Force }
    if (-not $swapped -and (Test-Path -LiteralPath $newApp)) { Remove-Item -LiteralPath $newApp -Recurse -Force }
  }
}

if ($ServeLegacyRedirect) {
  $legacy = New-Object Net.Sockets.TcpListener([Net.IPAddress]::Loopback,80)
  try {
    $legacy.Start()
    while ($true) {
      $client = $legacy.AcceptTcpClient()
      try {
        $client.ReceiveTimeout=5000; $client.SendTimeout=5000
        $stream=$client.GetStream(); $reader=New-Object IO.StreamReader($stream,[Text.Encoding]::ASCII,$false,4096,$true)
        $requestLine=$reader.ReadLine(); $legacyHost=''
        for ($line=$reader.ReadLine(); $null -ne $line -and $line -ne ''; $line=$reader.ReadLine()) { if ($line -match '^Host:\s*(.+)$') { $legacyHost=$Matches[1].Trim() } }
        if ($requestLine -match '^GET (/sehvia-desktop(?:\?[^ ]*)?) HTTP/1\.[01]$' -and $legacyHost -in @('localhost','127.0.0.1')) {
          $query=([Uri]::new('http://localhost'+$Matches[1])).Query
          Send-SehViaRedirect $stream ("http://localhost:4173/oauth-callback"+$query)
        } else { Send-SehViaResponse $stream 404 'text/plain; charset=utf-8' ([Text.Encoding]::UTF8.GetBytes('Not found')) $false }
      } catch { } finally { $client.Dispose() }
    }
  } finally { $legacy.Stop() }
  exit
}

if ($Serve) {
  $listener = New-Object Net.Sockets.TcpListener([Net.IPAddress]::Loopback,$port)
  $script:oauthResults=@{}
  try {
    $listener.Start()
    try {
      $legacyArgs=@('-NoProfile','-ExecutionPolicy','Bypass','-WindowStyle','Hidden','-File',('"'+$PSCommandPath+'"'),'-ServeLegacyRedirect')
      Start-Process -FilePath (Join-Path $env:WINDIR 'System32\WindowsPowerShell\v1.0\powershell.exe') -ArgumentList $legacyArgs -WindowStyle Hidden | Out-Null
    } catch { }
    while ($true) {
      $client = $listener.AcceptTcpClient()
      try {
        $client.ReceiveTimeout = 5000; $client.SendTimeout = 5000
        $stream = $client.GetStream()
        $reader = New-Object IO.StreamReader($stream,[Text.Encoding]::ASCII,$false,4096,$true)
        $requestLine = $reader.ReadLine()
        if (-not $requestLine -or $requestLine -notmatch '^(GET|HEAD|POST) (\S+) HTTP/1\.[01]$') {
          Send-SehViaResponse $stream 405 'text/plain; charset=utf-8' ([Text.Encoding]::UTF8.GetBytes('Method not allowed')) $false
          continue
        }
        $method = $Matches[1]; $target = $Matches[2]
        $hostHeader = ''; $originHeader=''; $contentTypeHeader=''; $contentLength=0
        for ($line = $reader.ReadLine(); $null -ne $line -and $line -ne ''; $line = $reader.ReadLine()) {
          if ($line -match '^Host:\s*(.+)$') { $hostHeader = $Matches[1].Trim() }
          if ($line -match '^Origin:\s*(.+)$') { $originHeader = $Matches[1].Trim() }
          if ($line -match '^Content-Type:\s*(.+)$') { $contentTypeHeader = $Matches[1].Trim() }
          if ($line -match '^Content-Length:\s*(\d+)$') { $contentLength=[int]$Matches[1] }
        }
        if ($target -notmatch '^/') { Send-SehViaResponse $stream 400 'text/plain; charset=utf-8' ([Text.Encoding]::UTF8.GetBytes('Bad path')) ($method -eq 'HEAD'); continue }
        if ($hostHeader -notin @("127.0.0.1:$port","localhost:$port")) { Send-SehViaResponse $stream 403 'text/plain; charset=utf-8' ([Text.Encoding]::UTF8.GetBytes('Forbidden')) ($method -eq 'HEAD'); continue }
        $path = [Uri]::UnescapeDataString(([Uri]::new($baseUrl + $target)).AbsolutePath)
        if ($hostHeader -eq "localhost:$port" -and $path -notin @('/oauth-start','/oauth-callback','/api/oauth-result')) { Send-SehViaResponse $stream 403 'text/plain; charset=utf-8' ([Text.Encoding]::UTF8.GetBytes('Forbidden')) ($method -eq 'HEAD'); continue }
        if ($path -eq '/api/oauth-result' -and $hostHeader -eq "127.0.0.1:$port" -and $method -eq 'GET') {
          $state=([Uri]::new($baseUrl+$target)).Query.TrimStart('?') -replace '^state=',''
          if ($state -notmatch '^[A-Za-z0-9_-]{20,100}$' -or -not $script:oauthResults.ContainsKey($state)) { Send-SehViaResponse $stream 404 'application/json; charset=utf-8' ([Text.Encoding]::UTF8.GetBytes('{}')) $false; continue }
          $result=$script:oauthResults[$state];$script:oauthResults.Remove($state)
          $body=$result|ConvertTo-Json -Depth 8 -Compress
          Send-SehViaResponse $stream 200 'application/json; charset=utf-8' ([Text.Encoding]::UTF8.GetBytes($body)) $false;continue
        }
        if ($path -eq '/api/oauth-result' -and $hostHeader -eq "localhost:$port" -and $method -eq 'POST') {
          if ($originHeader -ne 'http://localhost:4173' -or $contentTypeHeader -notmatch '^application/json(?:;|$)' -or $contentLength -lt 30 -or $contentLength -gt 20000) { Send-SehViaResponse $stream 403 'application/json; charset=utf-8' ([Text.Encoding]::UTF8.GetBytes('{}')) $false;continue }
          $buffer=New-Object char[] $contentLength;$read=0
          while ($read -lt $contentLength) { $count=$reader.Read($buffer,$read,$contentLength-$read);if($count -le 0){break};$read+=$count }
          try { $payload=(-join $buffer[0..($read-1)])|ConvertFrom-Json; if($read -ne $contentLength -or $payload.state -notmatch '^[A-Za-z0-9_-]{20,100}$' -or $payload.clientId -notmatch '^[0-9a-fA-F-]{36}$' -or -not $payload.token.access_token){throw 'Ungültiger OAuth-Rückruf.'};$script:oauthResults[[string]$payload.state]=@{clientId=[string]$payload.clientId;token=$payload.token};Send-SehViaResponse $stream 200 'application/json; charset=utf-8' ([Text.Encoding]::UTF8.GetBytes('{"ok":true}')) $false }
          catch { Send-SehViaResponse $stream 400 'application/json; charset=utf-8' ([Text.Encoding]::UTF8.GetBytes('{"ok":false}')) $false }
          continue
        }
        if ($path -eq '/__sehvia/health') { Send-SehViaResponse $stream 200 'text/plain; charset=utf-8' ([Text.Encoding]::UTF8.GetBytes($identity)) ($method -eq 'HEAD'); continue }
        if ($path -eq '/api/local-self-update') {
          if ($method -ne 'POST' -or $originHeader -ne $baseUrl -or $contentTypeHeader -notmatch '^application/json(?:;|$)') { Send-SehViaResponse $stream 403 'application/json; charset=utf-8' ([Text.Encoding]::UTF8.GetBytes('{"ok":false,"error":"Forbidden"}')) $false; continue }
          try { $result=Invoke-SehViaSelfUpdate; $body=$result|ConvertTo-Json -Compress; Send-SehViaResponse $stream 200 'application/json; charset=utf-8' ([Text.Encoding]::UTF8.GetBytes($body)) $false }
          catch { $message=$_.Exception.Message; $body=@{ok=$false;error=$message}|ConvertTo-Json -Compress; Send-SehViaResponse $stream 400 'application/json; charset=utf-8' ([Text.Encoding]::UTF8.GetBytes($body)) $false }
          continue
        }
        if ($method -eq 'POST') { Send-SehViaResponse $stream 405 'text/plain; charset=utf-8' ([Text.Encoding]::UTF8.GetBytes('Method not allowed')) $false; continue }
        if ($path -eq '/') { $path = '/index.html' }
        if ($path -eq '/oauth-start') { $path = '/oauth-start.html' }
        if ($path -eq '/oauth-callback') { $path = '/oauth-callback.html' }
        if ($path.Contains('\') -or $path.Contains([char]0)) { Send-SehViaResponse $stream 400 'text/plain; charset=utf-8' ([Text.Encoding]::UTF8.GetBytes('Bad path')) ($method -eq 'HEAD'); continue }
        $file = [IO.Path]::GetFullPath((Join-Path $root $path.TrimStart('/')))
        $prefix = $root.TrimEnd([IO.Path]::DirectorySeparatorChar) + [IO.Path]::DirectorySeparatorChar
        $extension = [IO.Path]::GetExtension($file).ToLowerInvariant()
        $mime = @{'.html'='text/html; charset=utf-8';'.js'='text/javascript; charset=utf-8';'.css'='text/css; charset=utf-8';'.json'='application/json; charset=utf-8';'.webmanifest'='application/manifest+json; charset=utf-8';'.svg'='image/svg+xml';'.png'='image/png';'.jpg'='image/jpeg';'.jpeg'='image/jpeg';'.gif'='image/gif';'.ico'='image/x-icon';'.woff'='font/woff';'.woff2'='font/woff2';'.pdf'='application/pdf'}
        if (-not $file.StartsWith($prefix,[StringComparison]::OrdinalIgnoreCase) -or -not $mime.ContainsKey($extension)) { Send-SehViaResponse $stream 403 'text/plain; charset=utf-8' ([Text.Encoding]::UTF8.GetBytes('Forbidden')) ($method -eq 'HEAD'); continue }
        if (-not [IO.File]::Exists($file)) { Send-SehViaResponse $stream 404 'text/plain; charset=utf-8' ([Text.Encoding]::UTF8.GetBytes('Not found')) ($method -eq 'HEAD'); continue }
        Send-SehViaResponse $stream 200 $mime[$extension] ([IO.File]::ReadAllBytes($file)) ($method -eq 'HEAD')
      } catch { }
      finally { $client.Dispose() }
    }
  } finally { $listener.Stop() }
  exit
}

try {
  if (-not (Test-Path -LiteralPath (Join-Path $root 'index.html'))) { throw 'index.html fehlt. Das ZIP bitte vollstaendig entpacken.' }
  $health = Get-SehViaHealth
  if ($health -and $health -ne $identity) { throw 'Port 4173 wird bereits von einem anderen lokalen Dienst oder einer anderen SehVia-Kopie verwendet. Diese zuerst beenden.' }
  if (-not $health) {
    $arguments = @('-NoProfile','-ExecutionPolicy','Bypass','-WindowStyle','Hidden','-File',('"'+$PSCommandPath+'"'),'-Serve')
    $server = Start-Process -FilePath (Join-Path $env:WINDIR 'System32\WindowsPowerShell\v1.0\powershell.exe') -ArgumentList $arguments -WindowStyle Hidden -PassThru
    for ($attempt=0; $attempt -lt 50; $attempt++) {
      Start-Sleep -Milliseconds 200
      $health = Get-SehViaHealth
      if ($health) { break }
      if ($server.HasExited) { break }
    }
    if ($health -ne $identity) { throw 'Der lokale SehVia-Server konnte Port 4173 nicht starten. Bitte pruefen, ob der Port belegt ist.' }
  }
  $browser = @(
    (Join-Path ${env:ProgramFiles(x86)} 'Microsoft\Edge\Application\msedge.exe'),
    (Join-Path $env:ProgramFiles 'Microsoft\Edge\Application\msedge.exe'),
    (Join-Path $env:LOCALAPPDATA 'Microsoft\Edge\Application\msedge.exe'),
    (Join-Path $env:ProgramFiles 'Google\Chrome\Application\chrome.exe'),
    (Join-Path ${env:ProgramFiles(x86)} 'Google\Chrome\Application\chrome.exe'),
    (Join-Path $env:LOCALAPPDATA 'Google\Chrome\Application\chrome.exe')
  ) | Where-Object { Test-Path -LiteralPath $_ } | Select-Object -First 1
  if (-not $browser) { throw 'Microsoft Edge oder Google Chrome wurde nicht gefunden.' }
  $shortcutPath = Join-Path ([Environment]::GetFolderPath('DesktopDirectory')) 'SehVia PRO.lnk'
  try {
    $shell = New-Object -ComObject WScript.Shell
    $shortcut = $shell.CreateShortcut($shortcutPath)
    $shortcut.TargetPath = Join-Path $env:WINDIR 'System32\wscript.exe'
    $shortcut.Arguments = '"' + (Join-Path (Split-Path -Parent $root) 'SehVia PRO starten.vbs') + '"'
    $shortcut.WorkingDirectory = (Split-Path -Parent $root)
    $shortcut.IconLocation = (Join-Path $root 'app-icon.ico') + ',0'
    $shortcut.Description = 'SehVia PRO im App-Fenster starten'
    $shortcut.Save()
  } catch { }
  if ($BrowserTab) { Start-Process -FilePath $browser -ArgumentList $baseUrl }
  else { Start-Process -FilePath $browser -ArgumentList "--app=$baseUrl" }
} catch {
  try { (New-Object -ComObject WScript.Shell).Popup($_.Exception.Message,0,'SehVia PRO',48) | Out-Null }
  catch { Write-Error $_ }
  exit 1
}
