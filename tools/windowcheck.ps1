$ErrorActionPreference = 'Stop'
trap {
    if ($env:GITHUB_ACTIONS -eq 'true') {
        $line = $_.InvocationInfo.ScriptLineNumber
        $message = $_.Exception.Message -replace '[\r\n]+', ' '
        Write-Host "::error file=tools/windowcheck.ps1,line=${line}::$message"
    }
    break
}
$root = Split-Path $PSScriptRoot
$work = Join-Path $root ('.cache\window-' + [guid]::NewGuid().ToString('N'))
$null = New-Item -ItemType Directory -Path $work
Add-Type -AssemblyName System.IO.Compression.FileSystem
[IO.Compression.ZipFile]::ExtractToDirectory("$root\release\CogniRogue-Windows-x64.zip", $work)
$exe = "$work\CogniRogue\CogniRogue.exe"
$start = New-Object Diagnostics.ProcessStartInfo
$start.FileName = $exe
$start.UseShellExecute = $false
$start.WorkingDirectory = $work
$start.EnvironmentVariables['LOCALAPPDATA'] = $work + '\profile'
$start.EnvironmentVariables['COG_WINDOW_CHECK'] = '1'
$start.EnvironmentVariables['PATH'] = "$env:SystemRoot\System32;$env:SystemRoot"
$start.EnvironmentVariables['TEMP'] = $work
$start.EnvironmentVariables['TMP'] = $work
$marker = "$work\profile\CogniRogue\canvas.ok"
function Test-GamePort {
    $client = New-Object Net.Sockets.TcpClient
    try { $client.Connect('127.0.0.1',17777); return $true }
    catch { return $false }
    finally { $client.Dispose() }
}
if (Test-GamePort) { throw 'Port 17777 already in use' }
# Read the actual Win32 MessageBox even when the runner has no UI Automation tree.
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
using System.Text;
public static class GameDialog {
    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    static extern IntPtr FindWindowEx(IntPtr parent, IntPtr after, string type, string title);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    static extern IntPtr SendMessageTimeout(IntPtr window, uint message, IntPtr size,
        StringBuilder text, uint flags, uint timeout, out IntPtr result);

    public static string Message(IntPtr window) {
        var child = IntPtr.Zero;
        var text = new StringBuilder(2048);
        while ((child = FindWindowEx(window, child, "Static", null)) != IntPtr.Zero) {
            IntPtr length;
            // WM_GETTEXT with SMTO_ABORTIFHUNG, bounded even if the launcher hangs.
            if (SendMessageTimeout(child, 0x000D, (IntPtr)text.Capacity, text, 2, 500, out length)
                    != IntPtr.Zero && length != IntPtr.Zero) return text.ToString();
        }
        return "";
    }
}
'@
function Test-LaunchWarning([string]$pattern) {
    $probe = [Diagnostics.Process]::Start($start)
    $message = ''
    try {
        for ($i=0; $i -lt 100; $i++) {
            Start-Sleep -Milliseconds 200
            $probe.Refresh()
            if ($probe.HasExited) { throw "Exit $($probe.ExitCode) before warning: $pattern" }
            if (!$probe.MainWindowHandle.ToInt64()) { continue }
            $message = [GameDialog]::Message($probe.MainWindowHandle)
            if ($message -match $pattern) { break }
        }
        if ($i -eq 100) {
            throw "Missing warning '$pattern' (window=$($probe.MainWindowHandle), text=$message, port open=$(Test-GamePort))"
        }
        if (Test-GamePort) { throw "Service still running after warning: $pattern" }
        Write-Output "Warning OK: $pattern"
    } finally {
        if (!$probe.HasExited) { $probe.Kill(); $probe.WaitForExit() }
    }
}
# Point WebView2 at an empty runtime folder without changing the installed runtime.
$start.EnvironmentVariables['WEBVIEW2_BROWSER_EXECUTABLE_FOLDER'] = $work
try {
    Test-LaunchWarning 'WebView2 Runtime'
} finally {
    $start.EnvironmentVariables.Remove('WEBVIEW2_BROWSER_EXECUTABLE_FOLDER')
}
foreach ($pass in 1,2) {
    $start.EnvironmentVariables['COG_STORAGE_CHECK'] = 'write'
    if ($pass -eq 2) {
        $start.EnvironmentVariables['COG_STORAGE_CHECK'] = 'read'
        Rename-Item -LiteralPath "$work\CogniRogue" -NewName 'Upgrade'
        $start.FileName = "$work\Upgrade\CogniRogue.exe"
        [IO.File]::WriteAllText($marker,'')
    }
    $game = [Diagnostics.Process]::Start($start)
    try {
        for ($i=0; $i -lt 160; $i++) {
            if ($game.HasExited) { throw "Early exit: $($game.ExitCode)" }
            if ((Test-Path $marker) -and (Get-Content $marker -Raw) -eq 'OK') { break }
            Start-Sleep -Milliseconds 250
        }
        if ($i -eq 160) { throw "Canvas timeout: $work" }
        $health = Invoke-RestMethod http://127.0.0.1:17777/api/health
        $banks = Invoke-RestMethod http://127.0.0.1:17777/api/banks
        if ($health.apiVersion -ne 1 -or 'words' -notin (@($banks.id) + @($banks.banks.id))) { throw 'API check failed' }
        $second = [Diagnostics.Process]::Start($start)
        if (!$second.WaitForExit(5000) -or $second.ExitCode -ne 0 -or $game.HasExited) { throw 'Duplicate launch failed' }
        Write-Output "Pass $pass canvas, API and single instance OK"
    } finally {
        if (!$game.HasExited) {
            $null = $game.CloseMainWindow()
            if (!$game.WaitForExit(20000)) { $game.Kill(); throw 'Window did not exit' }
        }
    }
    if ($game.ExitCode -ne 0 -or (Test-GamePort)) { throw 'Shutdown failed' }
    Write-Output 'Window closed and service stopped'
}

# Only modify this test's extracted copy.
$bootstrap = "$work\Upgrade\resources\launcher.py"
$original = [IO.File]::ReadAllText($bootstrap)
$utf8 = New-Object Text.UTF8Encoding($false)
[IO.File]::WriteAllText($bootstrap, "import sys; print('unexpected', flush=True); sys.stdin.buffer.read(1)", $utf8)
Test-LaunchWarning '\u8bf7\u68c0\u67e5'
[IO.File]::WriteAllText($marker,'')
$crash = @'
import os, threading, time
from pathlib import Path
def simulate_failure():
    marker = Path(os.environ['LOCALAPPDATA']) / 'CogniRogue' / 'canvas.ok'
    while not marker.exists() or not marker.stat().st_size:
        time.sleep(0.1)
    os._exit(9)
threading.Thread(target=simulate_failure, daemon=True).start()
'@
[IO.File]::WriteAllText($bootstrap, $crash + [Environment]::NewLine + $original, $utf8)
Test-LaunchWarning 'launcher\.log'
if ((Get-Content $marker -Raw) -ne 'OK') { throw 'Crash probe did not reach a rendered game' }

$resolved = (Resolve-Path -LiteralPath $work).Path
if ((Split-Path $resolved) -eq (Resolve-Path "$root\.cache").Path -and
    (Split-Path $resolved -Leaf) -match '^window-[0-9a-f]{32}$') {
    Remove-Item -LiteralPath $resolved -Recurse -Force
}
