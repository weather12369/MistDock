param(
  [string]$Out = "docs\screenshots\screen.png",
  [switch]$AllScreens
)

# Make this PowerShell process per-monitor DPI aware before touching WinForms so
# the capture covers the real physical pixel bounds instead of a DPI-virtualized crop.
Add-Type @"
using System;
using System.Runtime.InteropServices;
public static class MistDockDpi {
  [DllImport("user32.dll", SetLastError = true)]
  public static extern bool SetProcessDpiAwarenessContext(IntPtr value);
}
"@
[MistDockDpi]::SetProcessDpiAwarenessContext([IntPtr](-4)) | Out-Null

Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing

$screens = [System.Windows.Forms.Screen]::AllScreens
$left = ($screens | ForEach-Object { $_.Bounds.Left } | Measure-Object -Minimum).Minimum
$top = ($screens | ForEach-Object { $_.Bounds.Top } | Measure-Object -Minimum).Minimum
$right = ($screens | ForEach-Object { $_.Bounds.Right } | Measure-Object -Maximum).Maximum
$bottom = ($screens | ForEach-Object { $_.Bounds.Bottom } | Measure-Object -Maximum).Maximum

if (-not $AllScreens) {
  $primary = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds
  $left = $primary.Left; $top = $primary.Top; $right = $primary.Right; $bottom = $primary.Bottom
}

$width = $right - $left
$height = $bottom - $top
$bmp = New-Object System.Drawing.Bitmap $width, $height
$g = [System.Drawing.Graphics]::FromImage($bmp)
$g.CopyFromScreen($left, $top, 0, 0, (New-Object System.Drawing.Size $width, $height))
$dir = Split-Path -Parent $Out
if ($dir -and -not (Test-Path $dir)) { New-Item -ItemType Directory -Force -Path $dir | Out-Null }
$bmp.Save($Out, [System.Drawing.Imaging.ImageFormat]::Png)
$g.Dispose()
$bmp.Dispose()
Write-Output "saved $Out (${width}x${height})"
