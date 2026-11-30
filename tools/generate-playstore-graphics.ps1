param([string]$Source = (Join-Path (Split-Path -Parent $PSScriptRoot) 'sehvia-pro-icon.png'))
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing
$root = Split-Path -Parent $PSScriptRoot
$destination = Join-Path $root 'release/playstore'
New-Item -ItemType Directory -Force -Path $destination | Out-Null
$sourceImage = [Drawing.Image]::FromFile($Source)
try {
  if ($sourceImage.Width -ne $sourceImage.Height -or $sourceImage.Width -lt 512) { throw 'Die Icon-Vorlage muss quadratisch und mindestens 512 Pixel groß sein.' }
  $icon = [Drawing.Bitmap]::new(512,512,[Drawing.Imaging.PixelFormat]::Format32bppArgb)
  $g = [Drawing.Graphics]::FromImage($icon)
  try {
    $g.Clear([Drawing.Color]::FromArgb(255,18,43,52))
    $g.InterpolationMode = [Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
    $g.DrawImage($sourceImage,0,0,512,512)
  } finally { $g.Dispose() }
  try { $icon.Save((Join-Path $destination 'playstore-icon-512x512.png'),[Drawing.Imaging.ImageFormat]::Png) } finally { $icon.Dispose() }

  $banner = [Drawing.Bitmap]::new(1024,500,[Drawing.Imaging.PixelFormat]::Format24bppRgb)
  $g = [Drawing.Graphics]::FromImage($banner)
  try {
    $g.SmoothingMode = [Drawing.Drawing2D.SmoothingMode]::HighQuality
    $g.InterpolationMode = [Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
    $background = [Drawing.Drawing2D.LinearGradientBrush]::new([Drawing.Rectangle]::new(0,0,1024,500),[Drawing.Color]::FromArgb(13,32,42),[Drawing.Color]::FromArgb(29,77,87),0)
    try { $g.FillRectangle($background,0,0,1024,500) } finally { $background.Dispose() }
    $g.DrawImage($sourceImage,58,70,360,360)
    $titleFont = [Drawing.Font]::new('Arial',55,[Drawing.FontStyle]::Bold,[Drawing.GraphicsUnit]::Pixel)
    $subtitleFont = [Drawing.Font]::new('Arial',27,[Drawing.FontStyle]::Regular,[Drawing.GraphicsUnit]::Pixel)
    $titleBrush = [Drawing.SolidBrush]::new([Drawing.Color]::White)
    $subtitleBrush = [Drawing.SolidBrush]::new([Drawing.Color]::FromArgb(218,238,238))
    try {
      $g.DrawString('SehVia PRO',$titleFont,$titleBrush,448,143)
      $g.DrawString('Die moderne Tablet- & Praxissoftware',$subtitleFont,$subtitleBrush,451,256)
      $g.DrawString('für Augenoptiker',$subtitleFont,$subtitleBrush,451,301)
    } finally { $titleFont.Dispose(); $subtitleFont.Dispose(); $titleBrush.Dispose(); $subtitleBrush.Dispose() }
  } finally { $g.Dispose() }
  try { $banner.Save((Join-Path $destination 'playstore-feature-graphic-1024x500.png'),[Drawing.Imaging.ImageFormat]::Png) } finally { $banner.Dispose() }
  Write-Output 'Play-Store-Grafiken erzeugt.'
} finally { $sourceImage.Dispose() }
