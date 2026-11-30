param([string]$Source = (Join-Path (Split-Path -Parent $PSScriptRoot) 'sehvia-pro-icon.png'))
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
if (-not (Test-Path -LiteralPath $Source)) { throw "Icon-Vorlage fehlt: $Source" }
Add-Type -AssemblyName System.Drawing
$sourceImage = [Drawing.Image]::FromFile($Source)
try {
  if ($sourceImage.Width -ne $sourceImage.Height -or $sourceImage.Width -lt 512) { throw 'Die Icon-Vorlage muss quadratisch und mindestens 512 Pixel groß sein.' }
  function New-IconBitmap([int]$size,[double]$scale=1) {
    $bitmap = New-Object Drawing.Bitmap($size,$size)
    $graphics = [Drawing.Graphics]::FromImage($bitmap)
    try {
      $graphics.Clear([Drawing.Color]::Transparent)
      $graphics.InterpolationMode = [Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
      $graphics.SmoothingMode = [Drawing.Drawing2D.SmoothingMode]::HighQuality
      $graphics.PixelOffsetMode = [Drawing.Drawing2D.PixelOffsetMode]::HighQuality
      $edge = [int][Math]::Round($size * $scale)
      $offset = [int][Math]::Floor(($size - $edge) / 2)
      $graphics.DrawImage($sourceImage,(New-Object Drawing.Rectangle($offset,$offset,$edge,$edge)))
    } finally { $graphics.Dispose() }
    return $bitmap
  }
  function Save-IconPng([string]$path,[int]$size,[double]$scale=1) {
    $folder = Split-Path -Parent $path
    New-Item -ItemType Directory -Force -Path $folder | Out-Null
    $bitmap = New-IconBitmap $size $scale
    try { $bitmap.Save($path,[Drawing.Imaging.ImageFormat]::Png) } finally { $bitmap.Dispose() }
  }
  function Save-IconIco([string]$path) {
    $sizes = @(16,32,48,64,128,256)
    $images = foreach ($size in $sizes) {
      $bitmap = New-IconBitmap $size
      $stream = New-Object IO.MemoryStream
      try { $bitmap.Save($stream,[Drawing.Imaging.ImageFormat]::Png); ,$stream.ToArray() }
      finally { $stream.Dispose(); $bitmap.Dispose() }
    }
    $stream = [IO.File]::Create($path)
    $writer = New-Object IO.BinaryWriter($stream)
    try {
      $writer.Write([uint16]0); $writer.Write([uint16]1); $writer.Write([uint16]$sizes.Count)
      $offset = 6 + 16 * $sizes.Count
      for ($i=0; $i -lt $sizes.Count; $i++) {
        $writer.Write([byte]($sizes[$i] % 256)); $writer.Write([byte]($sizes[$i] % 256))
        $writer.Write([byte]0); $writer.Write([byte]0)
        $writer.Write([uint16]1); $writer.Write([uint16]32)
        $writer.Write([uint32]$images[$i].Length); $writer.Write([uint32]$offset)
        $offset += $images[$i].Length
      }
      foreach ($bytes in $images) { $writer.Write([byte[]]$bytes) }
    } finally { $writer.Dispose(); $stream.Dispose() }
  }
  $web = Join-Path $root 'browser_test_merge_31042'
  Save-IconPng (Join-Path $web 'icon-192.png') 192
  Save-IconPng (Join-Path $web 'icon-512.png') 512
  Save-IconIco (Join-Path $web 'favicon.ico')
  Save-IconIco (Join-Path $root 'windows/app-icon.ico')
  foreach ($entry in @(@('mdpi',48,108),@('hdpi',72,162),@('xhdpi',96,216),@('xxhdpi',144,324),@('xxxhdpi',192,432))) {
    $density,$legacySize,$adaptiveSize = $entry
    Save-IconPng (Join-Path $root "native_pdf_fix/res/mipmap-$density/ic_launcher.png") $legacySize
    Save-IconPng (Join-Path $root "native_pdf_fix/res/drawable-$density/ic_launcher_foreground.png") $adaptiveSize (2.0/3.0)
  }
  $adaptiveDir = Join-Path $root 'native_pdf_fix/res/mipmap-anydpi-v26'
  $valuesDir = Join-Path $root 'native_pdf_fix/res/values'
  New-Item -ItemType Directory -Force -Path $adaptiveDir,$valuesDir | Out-Null
  [IO.File]::WriteAllText((Join-Path $adaptiveDir 'ic_launcher.xml'),'<adaptive-icon xmlns:android="http://schemas.android.com/apk/res/android"><background android:drawable="@color/ic_launcher_background"/><foreground android:drawable="@drawable/ic_launcher_foreground"/></adaptive-icon>')
  [IO.File]::WriteAllText((Join-Path $valuesDir 'ic_launcher_background.xml'),'<resources><color name="ic_launcher_background">#17333F</color></resources>')
  Write-Output 'SehVia-PRO-Icons für Web, Windows und Android erzeugt.'
} finally { $sourceImage.Dispose() }
