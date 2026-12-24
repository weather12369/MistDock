param(
  [Parameter(Mandatory = $true)][int]$FromX,
  [Parameter(Mandatory = $true)][int]$FromY,
  [Parameter(Mandatory = $true)][int]$ToX,
  [Parameter(Mandatory = $true)][int]$ToY,
  [int]$Steps = 20,
  [int]$StepMs = 16,
  [int]$HoldBeforeMs = 120,
  [int]$HoldAfterMs = 140,
  [switch]$NoRelease
)

# Dev helper: drives a real left-button drag in physical screen pixels.
# Coordinates are physical pixels (DIP * display scale), so resize handles and
# drag-and-drop gestures can be exercised end-to-end with native polling.
Add-Type @"
using System;
using System.Runtime.InteropServices;
public static class MistDockMouse {
  [DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y);
  [DllImport("user32.dll")] public static extern void mouse_event(uint flags, uint dx, uint dy, uint data, UIntPtr extra);
  [DllImport("user32.dll")] public static extern bool SetProcessDpiAwarenessContext(IntPtr value);
  public const uint LEFTDOWN = 0x0002, LEFTUP = 0x0004;
}
"@

# Without DPI awareness SetCursorPos would treat physical pixels as logical.
[MistDockMouse]::SetProcessDpiAwarenessContext([IntPtr]-4) | Out-Null

[MistDockMouse]::SetCursorPos($FromX, $FromY) | Out-Null
Start-Sleep -Milliseconds 160
Write-Output "down $([DateTimeOffset]::Now.ToUnixTimeMilliseconds()) at $FromX,$FromY"
[MistDockMouse]::mouse_event([MistDockMouse]::LEFTDOWN, 0, 0, 0, [UIntPtr]::Zero)
Start-Sleep -Milliseconds $HoldBeforeMs

for ($i = 1; $i -le $Steps; $i++) {
  $x = [int][Math]::Round($FromX + ($ToX - $FromX) * $i / $Steps)
  $y = [int][Math]::Round($FromY + ($ToY - $FromY) * $i / $Steps)
  [MistDockMouse]::SetCursorPos($x, $y) | Out-Null
  Start-Sleep -Milliseconds $StepMs
}

Start-Sleep -Milliseconds $HoldAfterMs
if (-not $NoRelease) {
  [MistDockMouse]::mouse_event([MistDockMouse]::LEFTUP, 0, 0, 0, [UIntPtr]::Zero)
  Write-Output "up $([DateTimeOffset]::Now.ToUnixTimeMilliseconds()) at $ToX,$ToY"
} else {
  Write-Output "holding at $ToX,$ToY"
}
