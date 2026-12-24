param(
  [Parameter(Mandatory = $true)][string]$OutDir,
  [int]$Frames = 24,
  [int]$IntervalMs = 40,
  [int]$X = 0,
  [int]$Y = 0,
  [int]$W = 0,
  [int]$H = 0,
  [switch]$HoldKeys,
  [int]$ReleaseAtFrame = -1
)

# Dev helper: captures a burst of frames in one process to inspect the
# enter/exit animation frame by frame. Crops to W x H at X,Y (physical px).
# With -HoldKeys it also holds Ctrl+Shift+Space during the burst (releasing at
# ReleaseAtFrame or at the end) so show/hide can be inspected without a human.
Add-Type -AssemblyName System.Drawing
Add-Type @"
using System;
using System.Runtime.InteropServices;
public static class MistDockDpi {
  [DllImport("user32.dll")] public static extern bool SetProcessDpiAwarenessContext(IntPtr value);
  [DllImport("user32.dll")] public static extern void keybd_event(byte vk, byte scan, uint flags, UIntPtr extra);
  public const byte VK_CONTROL = 0x11, VK_SHIFT = 0x10, VK_SPACE = 0x20;
  public const uint KEYUP = 0x0002;
  public static void ChordDown() {
    keybd_event(VK_CONTROL, 0, 0, UIntPtr.Zero);
    keybd_event(VK_SHIFT, 0, 0, UIntPtr.Zero);
    keybd_event(VK_SPACE, 0, 0, UIntPtr.Zero);
  }
  public static void ChordUp() {
    keybd_event(VK_SPACE, 0, KEYUP, UIntPtr.Zero);
    keybd_event(VK_SHIFT, 0, KEYUP, UIntPtr.Zero);
    keybd_event(VK_CONTROL, 0, KEYUP, UIntPtr.Zero);
  }
}
"@
[MistDockDpi]::SetProcessDpiAwarenessContext([IntPtr]-4) | Out-Null

New-Item -ItemType Directory -Force -Path $OutDir | Out-Null

if ($W -le 0 -or $H -le 0) {
  Add-Type -AssemblyName System.Windows.Forms
  $b = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds
  $W = $b.Width
  $H = $b.Height
}

$released = $false
if ($HoldKeys) { [MistDockDpi]::ChordDown() }
$start = [DateTimeOffset]::Now.ToUnixTimeMilliseconds()
$bitmap = New-Object System.Drawing.Bitmap($W, $H)
$gfx = [System.Drawing.Graphics]::FromImage($bitmap)
for ($i = 0; $i -lt $Frames; $i++) {
  if ($HoldKeys -and -not $released -and $ReleaseAtFrame -ge 0 -and $i -ge $ReleaseAtFrame) {
    $released = $true
    [MistDockDpi]::ChordUp()
  }
  $t = [DateTimeOffset]::Now.ToUnixTimeMilliseconds() - $start
  $gfx.CopyFromScreen($X, $Y, 0, 0, (New-Object System.Drawing.Size($W, $H)))
  $name = Join-Path $OutDir ("frame-{0:D2}-{1:D4}ms.png" -f $i, $t)
  $bitmap.Save($name, [System.Drawing.Imaging.ImageFormat]::Png)
  $next = $start + ($i + 1) * $IntervalMs
  $wait = $next - [DateTimeOffset]::Now.ToUnixTimeMilliseconds()
  if ($wait -gt 0) { Start-Sleep -Milliseconds $wait }
}
if ($HoldKeys -and -not $released) { [MistDockDpi]::ChordUp() }
$gfx.Dispose()
$bitmap.Dispose()
Write-Output "captured $Frames frames in $OutDir"
