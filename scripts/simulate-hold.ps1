param(
  [int]$HoldMs = 600,
  [int]$PreDelayMs = 0,
  [int]$EscAfterMs = 0,
  [string]$ClickAfterMs = ''
)

# Dev helper: injects Ctrl+Shift+Space via keybd_event so the global hold
# shortcut can be verified end-to-end without a human at the keyboard.
Add-Type @"
using System;
using System.Runtime.InteropServices;
public static class MistDockKeys {
  [DllImport("user32.dll")] public static extern void keybd_event(byte vk, byte scan, uint flags, UIntPtr extra);
  public const byte VK_CONTROL = 0x11, VK_SHIFT = 0x10, VK_SPACE = 0x20, VK_ESCAPE = 0x1B;
  public const uint KEYUP = 0x0002;
  [DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y);
  [DllImport("user32.dll")] public static extern void mouse_event(uint flags, uint dx, uint dy, uint data, UIntPtr extra);
  [DllImport("user32.dll")] public static extern bool SetProcessDpiAwarenessContext(IntPtr value);
}
"@

[MistDockKeys]::SetProcessDpiAwarenessContext([IntPtr]-4) | Out-Null

if ($PreDelayMs -gt 0) { Start-Sleep -Milliseconds $PreDelayMs }

$downAt = [DateTimeOffset]::Now.ToUnixTimeMilliseconds()
Write-Output "down $downAt"

[MistDockKeys]::keybd_event([MistDockKeys]::VK_CONTROL, 0, 0, [UIntPtr]::Zero)
[MistDockKeys]::keybd_event([MistDockKeys]::VK_SHIFT, 0, 0, [UIntPtr]::Zero)
[MistDockKeys]::keybd_event([MistDockKeys]::VK_SPACE, 0, 0, [UIntPtr]::Zero)

$escSent = $false
$clickSent = $false
$waited = 0
$step = 10
while ($waited -lt $HoldMs) {
  Start-Sleep -Milliseconds $step
  $waited += $step
  if (-not $escSent -and $EscAfterMs -gt 0 -and $waited -ge $EscAfterMs) {
    $escSent = $true
    [MistDockKeys]::keybd_event([MistDockKeys]::VK_ESCAPE, 0, 0, [UIntPtr]::Zero)
    Start-Sleep -Milliseconds 40
    [MistDockKeys]::keybd_event([MistDockKeys]::VK_ESCAPE, 0, [MistDockKeys]::KEYUP, [UIntPtr]::Zero)
    Write-Output "esc $([DateTimeOffset]::Now.ToUnixTimeMilliseconds())"
  }
  if (-not $clickSent -and $ClickAfterMs -ne '') {
    $parts = $ClickAfterMs.Split(',')
    if ($waited -ge [int]$parts[0]) {
      $clickSent = $true
      [MistDockKeys]::SetCursorPos([int]$parts[1], [int]$parts[2]) | Out-Null
      Start-Sleep -Milliseconds 80
      [MistDockKeys]::mouse_event(2, 0, 0, 0, [UIntPtr]::Zero)
      Start-Sleep -Milliseconds 50
      [MistDockKeys]::mouse_event(4, 0, 0, 0, [UIntPtr]::Zero)
      Write-Output "click $([DateTimeOffset]::Now.ToUnixTimeMilliseconds())"
    }
  }
}

$stamp = [DateTimeOffset]::Now.ToUnixTimeMilliseconds()
Write-Output "up $stamp"

[MistDockKeys]::keybd_event([MistDockKeys]::VK_SPACE, 0, [MistDockKeys]::KEYUP, [UIntPtr]::Zero)
[MistDockKeys]::keybd_event([MistDockKeys]::VK_SHIFT, 0, [MistDockKeys]::KEYUP, [UIntPtr]::Zero)
[MistDockKeys]::keybd_event([MistDockKeys]::VK_CONTROL, 0, [MistDockKeys]::KEYUP, [UIntPtr]::Zero)
