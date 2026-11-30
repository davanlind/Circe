<#
.SYNOPSIS
  Builds Circe's Capacitor Assets sources (client/assets/) and the Android splash
  drawables from the unmodified Circe Icon Pack v1.0 masters.

.DESCRIPTION
  - icon-only.png, icon-foreground.png, icon-background.png are byte-for-byte
    copies of pack masters (no re-encoding).
  - Splash screens place Master/Circe_Transparent_Glass_Tile_1024.png, unaltered
    apart from scaling, in the centre of the midnight canvas of Circe's default
    dark theme (#0B122E -> #141F4D with a soft celestial-purple and hearth-gold
    glow). The artwork's pixels are never edited.
  - Android splash drawables keep their existing sizes. Launcher icons
    (mipmap-*, drawable-*/ic_launcher_*) are never touched.

  Windows PowerShell 5.1 (System.Drawing). Run from the repository root:
    powershell -ExecutionPolicy Bypass -File packaging/branding/generate-circe-splash.ps1
#>
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing

$root = Resolve-Path (Join-Path $PSScriptRoot '..\..')
$pack = Join-Path $root 'packaging\branding\circe-icon-pack-v1.0\Circe_Icon_Pack'
$assets = Join-Path $root 'client\assets'
$res = Join-Path $root 'client\android\app\src\main\res'
$tilePath = Join-Path $pack 'Master\Circe_Transparent_Glass_Tile_1024.png'

# 1. Capacitor Assets icon sources: exact copies of the masters.
Copy-Item (Join-Path $pack 'Master\Circe_Approved_1024.png') (Join-Path $assets 'icon-only.png') -Force
Copy-Item (Join-Path $pack 'Android\Adaptive_Source\Foreground_1024.png') (Join-Path $assets 'icon-foreground.png') -Force
Copy-Item (Join-Path $pack 'Android\Adaptive_Source\Background_1024.png') (Join-Path $assets 'icon-background.png') -Force

$tile = [System.Drawing.Image]::FromFile($tilePath)

function New-CirceSplash([int]$width, [int]$height, [string]$outPath) {
    $bmp = New-Object System.Drawing.Bitmap($width, $height, [System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
    $g = [System.Drawing.Graphics]::FromImage($bmp)
    $g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::HighQuality
    $g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
    $g.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality
    $g.CompositingQuality = [System.Drawing.Drawing2D.CompositingQuality]::HighQuality

    # Midnight canvas, top to bottom.
    $rect = New-Object System.Drawing.Rectangle(0, 0, $width, $height)
    $canvas = New-Object System.Drawing.Drawing2D.LinearGradientBrush($rect,
        [System.Drawing.Color]::FromArgb(255, 11, 18, 46),
        [System.Drawing.Color]::FromArgb(255, 20, 31, 77), 90.0)
    $g.FillRectangle($canvas, $rect)
    $canvas.Dispose()

    $min = [Math]::Min($width, $height)
    $cx = $width / 2.0
    $cy = $height / 2.0

    # Soft glows: celestial purple behind the mark, hearth gold below it.
    function Add-Glow($g, [double]$x, [double]$y, [double]$rx, [double]$ry, [System.Drawing.Color]$color) {
        $path = New-Object System.Drawing.Drawing2D.GraphicsPath
        $path.AddEllipse([single]($x - $rx), [single]($y - $ry), [single](2 * $rx), [single](2 * $ry))
        $brush = New-Object System.Drawing.Drawing2D.PathGradientBrush($path)
        $brush.CenterColor = $color
        $brush.SurroundColors = @([System.Drawing.Color]::FromArgb(0, $color.R, $color.G, $color.B))
        $g.FillPath($brush, $path)
        $brush.Dispose(); $path.Dispose()
    }
    Add-Glow $g $cx $cy ($min * 0.62) ($min * 0.62) ([System.Drawing.Color]::FromArgb(110, 91, 75, 158))
    Add-Glow $g $cx ($cy + $min * 0.24) ($min * 0.36) ($min * 0.17) ([System.Drawing.Color]::FromArgb(30, 247, 181, 56))

    # The approved Glass Tile, scaled only. 1024 px on the 2732 canvas.
    $size = [int][Math]::Round($min * 0.375)
    $dest = New-Object System.Drawing.Rectangle([int][Math]::Round($cx - $size / 2.0), [int][Math]::Round($cy - $size / 2.0), $size, $size)
    $attrs = New-Object System.Drawing.Imaging.ImageAttributes
    $attrs.SetWrapMode([System.Drawing.Drawing2D.WrapMode]::TileFlipXY)
    $g.DrawImage($tile, $dest, 0, 0, $tile.Width, $tile.Height, [System.Drawing.GraphicsUnit]::Pixel, $attrs)
    $attrs.Dispose()

    $g.Dispose()
    $bmp.Save($outPath, [System.Drawing.Imaging.ImageFormat]::Png)
    $bmp.Dispose()
    Write-Output ("{0}  {1}x{2}" -f $outPath.Replace("$root\", ''), $width, $height)
}

# 2. Capacitor Assets splash sources. Circe is dark by default, so the light
#    and dark splash share the midnight canvas (no light flash before the app).
New-CirceSplash 2732 2732 (Join-Path $assets 'splash.png')
New-CirceSplash 2732 2732 (Join-Path $assets 'splash-dark.png')

# 3. Android splash drawables, at the size each one already has.
Get-ChildItem $res -Recurse -Filter 'splash.png' | ForEach-Object {
    $old = [System.Drawing.Image]::FromFile($_.FullName)
    $w = $old.Width; $h = $old.Height
    $old.Dispose()
    New-CirceSplash $w $h $_.FullName
}

$tile.Dispose()
