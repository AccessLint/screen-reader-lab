param(
    [Parameter(Mandatory)]
    [ValidateSet('empty', 'cleanup', 'focus')]
    [string] $Mode,
    [int] $BrowserId
)

$ErrorActionPreference = 'Stop'

function Test-EmptyDesktop {
    [Diagnostics.Process]::GetProcessesByName('chrome').Length -eq 0 -and
        [Diagnostics.Process]::GetProcessesByName('nvda').Length -eq 0
}

if ($Mode -eq 'cleanup') {
    for ($attempt = 0; $attempt -lt 20; $attempt++) {
        if (Test-EmptyDesktop) { exit 0 }
        Start-Sleep -Milliseconds 250
    }
    exit 1
}

if ($Mode -eq 'empty') {
    if (Test-EmptyDesktop) { exit 0 }
    exit 1
}

Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;

public static class DesktopFocus {
    [DllImport("user32.dll")]
    public static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")]
    public static extern uint GetWindowThreadProcessId(IntPtr window, out uint processId);
}
'@

$browser = Get-Process -Id $BrowserId
$readers = @(Get-Process -Name nvda)
if ($browser.ProcessName -ne 'chrome' -or $readers.Length -ne 1) { exit 1 }
$window = [DesktopFocus]::GetForegroundWindow()
[uint32] $ownerId = 0
$thread = [DesktopFocus]::GetWindowThreadProcessId($window, [ref]$ownerId)
if (!$thread -or $ownerId -ne $BrowserId) { exit 1 }

while ([Console]::ReadLine() -eq 'check') {
    if ($browser.HasExited -or $readers[0].HasExited) { exit 1 }
    if ([DesktopFocus]::GetForegroundWindow() -ne $window) { exit 1 }
    [Console]::WriteLine('focused')
}
